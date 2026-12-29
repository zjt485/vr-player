import AVFoundation
import SwiftUI

enum Source: String, CaseIterable {
    case vr180 = "VR180", fisheye = "鱼眼", original = "原片"
}

enum Eye: String, CaseIterable {
    case left = "左眼", right = "右眼", mono = "单目"
}

struct Viewpoint: Equatable {
    var source = Source.vr180
    var eye = Eye.left
    var fov = 118.0
    var panini = 0.85
    var lens = 180.0
    var yaw = 0.0
    var pitch = 0.0

    mutating func reset() {
        yaw = 0
        pitch = 0
        fov = 118
    }
}

@MainActor
final class Playback: ObservableObject {
    let player = AVPlayer()
    private(set) var output: AVPlayerItemVideoOutput?
    private var scopedURL: URL?
    @Published var camera = Viewpoint()
    @Published var name = ""
    @Published var duration = 0.0
    @Published var position = 0.0
    @Published var playing = false
    @Published var scrubbing = false
    @Published var seeking = false
    @Published var message: String?
    @Published var hasPicture = false
    @Published var stats = ""
    @Published var diagnostics = false
    @Published var lowPower = false

    private var epoch = 0
    private var pendingPreview: Double?
    private var busy = false
    private var lastPreview = -Double.infinity
    private var started = 0.0
    private var seekStart: Double?
    private var seekReport = "—"
    private var samples = 0
    private var lastReport = 0.0
    private var lastSize = ""
    private var active = true

    func open(_ url: URL) {
        close()
        if url.startAccessingSecurityScopedResource() { scopedURL = url }
        name = url.lastPathComponent
        let item = AVPlayerItem(url: url)
        let attrs: [String: Any] = [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
            kCVPixelBufferMetalCompatibilityKey as String: true,
            kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any]()
        ]
        let frames = AVPlayerItemVideoOutput(pixelBufferAttributes: attrs)
        frames.suppressesPlayerRendering = true
        item.add(frames)
        output = frames
        started = CACurrentMediaTime()
        lastReport = started
        player.replaceCurrentItem(with: item)
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback)
            try AVAudioSession.sharedInstance().setActive(true)
        } catch {
            message = "音频会话启动失败，" + error.localizedDescription
        }
        setPlaying(active)
    }

    func close() {
        setPlaying(false)
        invalidateSeeks()
        scrubbing = false
        player.replaceCurrentItem(with: nil)
        output = nil
        scopedURL?.stopAccessingSecurityScopedResource()
        scopedURL = nil
        hasPicture = false
        name = ""
        duration = 0
        position = 0
        samples = 0
        stats = ""
        lastSize = ""
        seekReport = "—"
        camera = Viewpoint()
        message = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    func fail(_ text: String) {
        close()
        message = text
    }

    func setActive(_ value: Bool) {
        active = value
        if !value {
            setPlaying(false)
            if scrubbing { finishScrub() }
        } else {
            started = CACurrentMediaTime()
        }
    }

    private func setPlaying(_ value: Bool) {
        playing = value
        UIApplication.shared.isIdleTimerDisabled = value
        if value && !seeking && !scrubbing {
            player.play()
        } else {
            player.pause()
        }
    }

    func toggle() {
        if !playing && duration > 0 && position >= duration - 0.05 {
            jump(to: 0)
        }
        setPlaying(!playing)
    }

    func ended(_ item: AVPlayerItem?) {
        guard let item, item === player.currentItem, !scrubbing, !seeking else { return }
        setPlaying(false)
        position = duration
    }

    // Called four times per second, never for every display refresh.
    func tick() {
        guard active, let item = player.currentItem else { return }
        if item.status == .failed || player.status == .failed {
            fail(item.error?.localizedDescription ?? player.error?.localizedDescription ?? "无法播放该视频")
            return
        }
        let now = CACurrentMediaTime()
        if !hasPicture && now - started > 20 && playing {
            fail("未收到可显示的视频帧。请确认文件已下载到本机，并检查视频格式。")
            return
        }
        if item.status == .readyToPlay {
            let length = item.duration.seconds
            if length.isFinite && length > 0 && length != duration { duration = length }
            if !scrubbing && !seeking {
                let seconds = player.currentTime().seconds
                if seconds.isFinite { position = max(0, min(seconds, duration)) }
                if playing && player.timeControlStatus == .paused { setPlaying(false) }
            }
        }
        if let seekStart, now - seekStart > 12, seeking {
            invalidateSeeks()
            setPlaying(false)
            message = "定位超时，已暂停。可以重新拖动或继续播放。"
        }
        if let seekStart, !seeking, !playing, now - seekStart > 1 {
            self.seekStart = nil
            seekReport = "—"
        }
        if now - lastReport >= 1 {
            if diagnostics {
                let fps = Double(samples)/(now-lastReport)
                stats = lastSize + String(format: "  ·  %.1f fps  ·  定位 %@", fps, seekReport)
            }
            lastReport = now
            samples = 0
        }
    }

    func submitted(_ buffer: CVPixelBuffer) {
        if !hasPicture {
            hasPicture = true
            lastSize = "\(CVPixelBufferGetWidth(buffer))×\(CVPixelBufferGetHeight(buffer))"
        }
        samples += 1
        if !seeking, let seekStart {
            seekReport = String(format: "%.0f ms", (CACurrentMediaTime()-seekStart)*1000)
            self.seekStart = nil
        }
    }

    // Only one preview seek can be in flight. A final seek supersedes all previews.
    private func invalidateSeeks() {
        epoch += 1
        pendingPreview = nil
        busy = false
        seeking = false
        seekStart = nil
        player.currentItem?.cancelPendingSeeks()
    }

    func beginScrub() {
        guard !scrubbing else { return }
        invalidateSeeks()
        scrubbing = true
        player.pause()
        lastPreview = -.infinity
    }

    func preview(_ value: Double) {
        beginScrub()
        position = min(max(0, value), duration)
        pendingPreview = position
        pumpPreview()
    }

    private func pumpPreview() {
        let now = CACurrentMediaTime()
        guard let target = pendingPreview, scrubbing, !busy, now-lastPreview >= 0.18 else { return }
        lastPreview = now
        busy = true
        pendingPreview = nil
        let token = epoch
        let tolerance = CMTime(seconds: 1, preferredTimescale: 600)
        player.seek(to: time(target), toleranceBefore: tolerance, toleranceAfter: tolerance) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.epoch == token else { return }
                self.busy = false
                self.pumpPreview()
            }
        }
    }

    private func time(_ value: Double) -> CMTime {
        // The exact end of a file may have audio but no video frame.
        CMTime(seconds: max(0, min(value, duration-0.1)), preferredTimescale: 600)
    }

    func finishScrub() {
        guard scrubbing else { return }
        jump(to: position)
    }

    func jump(to value: Double) {
        guard duration > 0 else { return }
        invalidateSeeks()
        scrubbing = false
        seeking = true
        player.pause()
        let target = time(value)
        position = target.seconds
        let token = epoch
        seekStart = CACurrentMediaTime()
        let tolerance = CMTime(seconds: 0.12, preferredTimescale: 600)
        player.seek(to: target, toleranceBefore: tolerance, toleranceAfter: tolerance) { [weak self] ok in
            Task { @MainActor in
                guard let self, self.epoch == token else { return }
                self.seeking = false
                if !ok {
                    self.seekStart = nil
                    self.setPlaying(false)
                    self.message = "这次定位未完成，请再试一次。"
                    return
                }
                if self.playing && self.active { self.player.play() }
            }
        }
    }
}
