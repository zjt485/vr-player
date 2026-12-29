import AVFoundation
import SwiftUI
import UniformTypeIdentifiers
import Combine

@main
struct VRFlowApp: App {
    var body: some Scene {
        WindowGroup { PlayerScreen().preferredColorScheme(.dark) }
    }
}

private let mint = Color(red: 0.40, green: 0.94, blue: 0.78)

struct PlayerScreen: View {
    @StateObject private var model = Playback()
    @Environment(\.scenePhase) private var phase
    @State private var picking = false
    @State private var controls = true
    @State private var tuning = false
    @State private var panStart: Viewpoint?
    @State private var zoomStart: Double?
    private let pulse = Timer.publish(every: 0.25, on: .main, in: .common).autoconnect()

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if model.output != nil {
                surface
                if !model.hasPicture || model.seeking {
                    ProgressView(model.seeking ? "正在定位" : "正在打开")
                        .padding(18).background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 18))
                        .allowsHitTesting(false)
                }
                if controls { overlay }
                if tuning { tuningPanel }
            } else {
                welcome
            }
        }
        .tint(mint)
        .statusBarHidden(model.output != nil && !controls)
        .persistentSystemOverlays(controls ? .automatic : .hidden)
        .fileImporter(isPresented: $picking, allowedContentTypes: [.movie]) { result in
            switch result {
            case .success(let url):
                controls = true
                tuning = false
                model.open(url)
            case .failure(let error): model.message = error.localizedDescription
            }
        }
        .alert("VRFlow", isPresented: Binding(get: { model.message != nil },
                                             set: { if !$0 { model.message = nil } })) {
            Button("好") { model.message = nil }
        } message: { Text(model.message ?? "") }
        .onReceive(pulse) { _ in model.tick() }
        .onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemDidPlayToEndTime)) {
            model.ended($0.object as? AVPlayerItem)
        }
        .onReceive(NotificationCenter.default.publisher(for: .AVPlayerItemFailedToPlayToEndTime)) {
            guard let item = $0.object as? AVPlayerItem, item === model.player.currentItem else { return }
            model.fail(item.error?.localizedDescription ?? "播放中断，请检查本地文件。")
        }
        .onChange(of: phase) { _, value in model.setActive(value == .active) }
        .onChange(of: model.playing) { _, value in if !value { controls = true } }
        .onChange(of: model.name) { _, _ in panStart = nil; zoomStart = nil }
    }

    private var welcome: some View {
        ZStack {
            RadialGradient(colors: [Color(red: 0.04, green: 0.20, blue: 0.20), .black],
                           center: .init(x: 0.5,y: 0.26), startRadius: 0, endRadius: 460)
                .ignoresSafeArea()
            ViewThatFits(in: .vertical) {
                VStack(spacing: 24) {
                    ZStack {
                        ForEach(0..<5) { i in
                            Ellipse().stroke(mint.opacity(0.25 + Double(i)*0.15), lineWidth: 1.6)
                                .frame(width: 142, height: 68).rotationEffect(.degrees(Double(i)*9-18))
                        }
                        Image(systemName: "play.fill").font(.title).foregroundStyle(mint)
                    }.frame(height: 116)
                    welcomeText
                }
                welcomeText
            }.padding(.horizontal, 28)
        }
    }

    private var welcomeText: some View {
        VStack(spacing: 14) {
            Text("VRFlow").font(.system(size: 42, weight: .bold, design: .rounded))
            Text("在平面屏幕上看 VR180").foregroundStyle(.secondary)
            Button { picking = true } label: {
                Label("打开本地视频", systemImage: "folder.fill")
                    .font(.headline).frame(maxWidth: 300).padding(.vertical, 9)
            }.buttonStyle(.borderedProminent).foregroundStyle(.black).clipShape(Capsule()).padding(.top, 12)
            Text("视频仅在本机播放").font(.footnote).foregroundStyle(.secondary)
        }
    }

    private var surface: some View {
        GeometryReader { proxy in
            VideoSurface(model: model, lowPower: model.lowPower, active: phase == .active)
                .contentShape(Rectangle())
                .onTapGesture(count: 2) { model.camera.reset() }
                .onTapGesture { controls.toggle() }
                .simultaneousGesture(DragGesture(minimumDistance: 8).onChanged { drag in
                    guard model.camera.source != .original else { return }
                    if panStart == nil { panStart = model.camera }
                    guard let base = panStart else { return }
                    let degrees = base.fov / Double(max(1, max(proxy.size.width,proxy.size.height)))
                    model.camera.yaw = max(-90,min(90,base.yaw-Double(drag.translation.width)*degrees))
                    model.camera.pitch = max(-85,min(85,base.pitch+Double(drag.translation.height)*degrees))
                }.onEnded { _ in panStart = nil })
                .simultaneousGesture(MagnifyGesture().onChanged { value in
                    guard model.camera.source != .original else { return }
                    if zoomStart == nil { zoomStart = model.camera.fov }
                    model.camera.fov = min(155, max(45, (zoomStart ?? 118)/Double(value.magnification)))
                }.onEnded { _ in zoomStart = nil })
        }.ignoresSafeArea()
    }

    private func icon(_ symbol: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 19,weight: .medium))
                .frame(width: 44,height: 44).contentShape(Rectangle())
        }.accessibilityLabel(label).foregroundStyle(.white)
    }

    private func clock(_ value: Double) -> String {
        let n = Int(value)
        if n >= 3600 { return String(format: "%d:%02d:%02d",n/3600,n/60%60,n%60) }
        return String(format: "%02d:%02d",n/60,n%60)
    }

    private var timeline: some View {
        GeometryReader { geo in
            let width = geo.size.width
            let track = max(1, width - 16)
            let offset = track * CGFloat(min(1, model.position / max(0.01, model.duration)))
            ZStack(alignment: .leading) {
                Capsule().fill(.white.opacity(0.32)).frame(width: track, height: 5).offset(x: 8)
                Capsule().fill(mint).frame(width: offset, height: 5).offset(x: 8)
                Circle().fill(.white).frame(width: 16, height: 16)
                    .scaleEffect(model.scrubbing ? 1.35 : 1).offset(x: offset)
            }
            .frame(width: width,height: 44,alignment: .leading).contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0).onChanged { drag in
                let t = SeekQueue.fraction(Double(drag.location.x),width: Double(width))
                model.preview(t * model.duration)
            }.onEnded { drag in
                let t = SeekQueue.fraction(Double(drag.location.x),width: Double(width))
                model.jump(to: t * model.duration)
            })
        }
        .frame(height: 44)
        .disabled(model.duration <= 0)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("播放进度")
        .accessibilityValue(clock(model.position))
        .accessibilityAdjustableAction { direction in
            model.jump(to: model.position + (direction == .increment ? 10 : -10))
        }
        .onDisappear { model.finishScrub() }
    }

    private var overlay: some View {
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                icon("xmark", "关闭视频") { model.close() }
                VStack(alignment: .leading, spacing: 3) {
                    Text(model.name).font(.subheadline.bold()).lineLimit(1).truncationMode(.middle)
                    Text(model.diagnostics ? model.stats : "拖动环视 · 双指缩放 · 双击复位")
                        .font(.caption.monospacedDigit()).lineLimit(1).minimumScaleFactor(0.65).foregroundStyle(mint)
                }
                Spacer()
                icon("scope", "视角复位") { model.camera.reset() }
                icon("slider.horizontal.3", "画面设置") { tuning = true }
            }.padding(8).background(.black.opacity(0.55))
            Spacer()
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Text(clock(model.position))
                    timeline
                    Text(clock(model.duration))
                }.font(.caption.monospacedDigit())
                HStack(spacing: 2) {
                    icon("gobackward.10", "后退十秒") { model.jump(to: model.position-10) }
                    icon(model.playing ? "pause.fill" : "play.fill", model.playing ? "暂停" : "播放") {
                        model.toggle()
                    }
                    icon("goforward.10", "前进十秒") { model.jump(to: model.position+10) }
                    Spacer()
                    Menu {
                        Picker("片源", selection: $model.camera.source) {
                            ForEach(Source.allCases,id: \.self) { Text($0.rawValue).tag($0) }
                        }
                    } label: {
                        Label(model.camera.source.rawValue, systemImage: "chevron.up")
                            .font(.subheadline.bold()).padding(.horizontal, 12).frame(height: 38)
                            .background(mint.opacity(0.14),in: Capsule())
                    }
                }
            }
            .padding(.horizontal,18).padding(.vertical,8).background(.black.opacity(0.62))
        }
    }

    private func adjustment(_ title: String, _ value: Binding<Double>, _ range: ClosedRange<Double>,
                            unit: String = "°", scale: Double = 1) -> some View {
        HStack {
            Text(title)
            Slider(value: value, in: range).accessibilityLabel(title)
            Text("\(Int((value.wrappedValue*scale).rounded()))\(unit)")
                .monospacedDigit().frame(minWidth: 46,alignment: .trailing)
        }.font(.subheadline)
    }

    private var tuningPanel: some View {
        GeometryReader { geo in
            ZStack(alignment: .bottomTrailing) {
                Color.black.opacity(0.16).ignoresSafeArea().onTapGesture { tuning = false }
                VStack(spacing: 8) {
                    HStack {
                        Text("画面设置").font(.headline)
                        Spacer()
                        Button("还原") { model.camera = Viewpoint() }
                        icon("xmark.circle.fill", "收起设置") { tuning = false }
                    }
                    ScrollView {
                        VStack(spacing: 14) {
                            Picker("片源",selection: $model.camera.source) {
                                ForEach(Source.allCases,id: \.self) { Text($0.rawValue).tag($0) }
                            }.pickerStyle(.segmented)
                            if model.camera.source != .original {
                                Picker("画面",selection: $model.camera.eye) {
                                    ForEach(Eye.allCases,id: \.self) { Text($0.rawValue).tag($0) }
                                }.pickerStyle(.segmented)
                                adjustment("视野",$model.camera.fov,45...155)
                                adjustment("边缘压缩",$model.camera.panini,0...1,unit: "%",scale: 100)
                                if model.camera.source == .fisheye {
                                    adjustment("镜头角度",$model.camera.lens,160...220)
                                }
                            }
                            Divider()
                            Toggle("省电模式 · 30 fps",isOn: $model.lowPower)
                            Toggle("显示性能数据",isOn: $model.diagnostics)
                        }.padding(.bottom,12)
                    }
                }
                .padding(.horizontal,18).padding(.top,6)
                .frame(width: min(338,geo.size.width-16), height: min(400,geo.size.height-16))
                .background(.ultraThinMaterial,in: RoundedRectangle(cornerRadius: 24)).padding(8)
            }
        }
    }
}
