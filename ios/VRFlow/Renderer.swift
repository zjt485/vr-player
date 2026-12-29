import AVFoundation
import MetalKit
import SwiftUI

struct VideoSurface: UIViewRepresentable {
    let model: Playback
    let lowPower: Bool
    let active: Bool

    func makeUIView(context: Context) -> MovieView {
        let view = MovieView(frame: .zero, device: MTLCreateSystemDefaultDevice())
        view.model = model
        view.prepare()
        return view
    }

    func updateUIView(_ view: MovieView, context: Context) {
        view.lowPower = lowPower
        view.isPaused = !active
        view.preferredFramesPerSecond = lowPower ? 30 : 60
    }

    static func dismantleUIView(_ view: MovieView, coordinator: ()) {
        view.isPaused = true
        view.model = nil
    }
}

// Retain both Core Video wrappers (and hence their surfaces) until GPU completion.
private final class Frame {
    let buffer: CVPixelBuffer
    let yRef: CVMetalTexture
    let uvRef: CVMetalTexture
    let y: MTLTexture
    let uv: MTLTexture
    let color: SIMD4<Float>

    init?(_ buffer: CVPixelBuffer, cache: CVMetalTextureCache) {
        guard CVPixelBufferGetPixelFormatType(buffer) == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
              CVPixelBufferGetPlaneCount(buffer) == 2 else { return nil }
        func plane(_ n: Int, _ format: MTLPixelFormat) -> CVMetalTexture? {
            var ref: CVMetalTexture?
            let result = CVMetalTextureCacheCreateTextureFromImage(
                kCFAllocatorDefault, cache, buffer, nil, format,
                CVPixelBufferGetWidthOfPlane(buffer,n), CVPixelBufferGetHeightOfPlane(buffer,n), n, &ref)
            return result == kCVReturnSuccess ? ref : nil
        }
        guard let yr = plane(0, .r8Unorm), let uvr = plane(1, .rg8Unorm),
              let y = CVMetalTextureGetTexture(yr), let uv = CVMetalTextureGetTexture(uvr) else { return nil }
        self.buffer = buffer
        self.yRef = yr
        self.uvRef = uvr
        self.y = y
        self.uv = uv
        let matrix = CVBufferCopyAttachment(buffer, kCVImageBufferYCbCrMatrixKey, nil) as? String
        if matrix == (kCVImageBufferYCbCrMatrix_ITU_R_601_4 as String) {
            color = SIMD4(1.402, -0.344136, -0.714136, 1.772)
        } else if matrix == (kCVImageBufferYCbCrMatrix_ITU_R_2020 as String) {
            color = SIMD4(1.4746, -0.16455, -0.57135, 1.8814)
        } else {
            color = SIMD4(1.5748, -0.187324, -0.468124, 1.8556)
        }
    }
}

private struct Parameters {
    var camera: SIMD4<Float>
    var projection: SIMD4<Float>
    var geometry: SIMD4<Float>
    var color: SIMD4<Float>

    init(view: Viewpoint, size: CGSize, frame: Frame) {
        let yaw = Float(view.yaw) * .pi / 180
        let pitch = Float(view.pitch) * .pi / 180
        let raw = view.source == .original
        let lens: Float = view.source == .fisheye ? Float(view.lens) * .pi / 180 : 0
        camera = SIMD4(cos(yaw), sin(yaw), cos(pitch), sin(pitch))
        projection = SIMD4(Float(view.fov) * .pi / 360, Float(view.panini), lens, raw ? 1 : 0)
        geometry = SIMD4(Float(size.width/size.height), Float(frame.y.width)/Float(frame.y.height),
                         !raw && view.eye == .right ? 0.5 : 0, raw || view.eye == .mono ? 1 : 0.5)
        color = frame.color
    }
}

final class MovieView: MTKView {
    weak var model: Playback?
    private var queue: MTLCommandQueue?
    private var state: MTLRenderPipelineState?
    private var cache: CVMetalTextureCache?
    private let slots = DispatchSemaphore(value: 2)
    private weak var source: AVPlayerItemVideoOutput?
    private var videoFrame: Frame?
    private var lastView: Viewpoint?
    private var lastSize: CGSize = .zero
    private var needsSubmission = false
    private var fresh = false
    var lowPower = false {
        didSet { if oldValue != lowPower { setNeedsLayout() } }
    }

    func prepare() {
        isOpaque = true
        backgroundColor = .black
        autoResizeDrawable = false
        colorPixelFormat = .bgra8Unorm
        guard let device, let queue = device.makeCommandQueue(),
              let library = device.makeDefaultLibrary(),
              CVMetalTextureCacheCreate(kCFAllocatorDefault,nil,device,nil,&cache) == kCVReturnSuccess
        else { report("无法初始化 Metal，请检查设备和安装包。"); return }
        self.queue = queue
        let descriptor = MTLRenderPipelineDescriptor()
        descriptor.vertexFunction = library.makeFunction(name: "fullscreen")
        descriptor.fragmentFunction = library.makeFunction(name: "videoPixel")
        descriptor.colorAttachments[0].pixelFormat = colorPixelFormat
        do { state = try device.makeRenderPipelineState(descriptor: descriptor) }
        catch { report(error.localizedDescription) }
        setNeedsLayout()
    }

    private func report(_ message: String) {
        isPaused = true
        Task { @MainActor [weak self] in self?.model?.fail(message) }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let longSide = max(bounds.width,bounds.height)
        guard longSide > 0 else { return }
        let scale = min(contentScaleFactor, (lowPower ? 1280 : 2304)/longSide)
        let size = CGSize(width: (bounds.width*scale).rounded(), height: (bounds.height*scale).rounded())
        if size != drawableSize { drawableSize = size }
    }

    override func draw(_ rect: CGRect) {
        autoreleasepool { render() }
    }

    private func render() {
        guard let model, let output = model.output, let cache, let queue, let state,
              drawableSize.width > 0, drawableSize.height > 0 else { return }
        if output !== source {
            source = output
            videoFrame = nil
            CVMetalTextureCacheFlush(cache,0)
        }
        guard slots.wait(timeout: .now()) == .success else { return }
        var committed = false
        defer { if !committed { slots.signal() } }
        // Keep the last submitted picture until the final seek has completed.
        if !model.seeking {
            let time = output.itemTime(forHostTime: CACurrentMediaTime())
            if time.isValid, output.hasNewPixelBuffer(forItemTime: time),
               let image = output.copyPixelBuffer(forItemTime: time, itemTimeForDisplay: nil) {
                guard let mapped = Frame(image,cache: cache) else {
                    report("无法将该视频转换为 Metal 所需的双平面 SDR 纹理。")
                    return
                }
                videoFrame = mapped
                fresh = true
                needsSubmission = true
            }
        }
        let view = model.camera
        guard let frame = videoFrame, needsSubmission || view != lastView || lastSize != drawableSize,
              let pass = currentRenderPassDescriptor, let drawable = currentDrawable,
              let command = queue.makeCommandBuffer(),
              let encoder = command.makeRenderCommandEncoder(descriptor: pass) else { return }
        var parameters = Parameters(view: view, size: drawableSize, frame: frame)
        encoder.setRenderPipelineState(state)
        encoder.setFragmentBytes(&parameters, length: MemoryLayout<Parameters>.stride, index: 0)
        encoder.setFragmentTexture(frame.y,index: 0)
        encoder.setFragmentTexture(frame.uv,index: 1)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()
        command.present(drawable)
        let gate = slots
        command.addCompletedHandler { [frame, weak self, weak output] result in
            withExtendedLifetime(frame) { _ = gate.signal() }
            if result.status == .error {
                Task { @MainActor in
                    guard let self, let output, self.model?.output === output else { return }
                    self.report("GPU 提交失败，请尝试省电模式。")
                }
            }
        }
        committed = true
        command.commit()
        if fresh { model.submitted(frame.buffer) }
        fresh = false
        lastView = view
        lastSize = drawableSize
        needsSubmission = false
    }
}
