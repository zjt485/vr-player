"""Add a camera control and pause on a common frame in the disposable test project."""
from pathlib import Path
app = Path('build/sim/VRFlow/VRFlowApp.swift')
text = app.read_text()
assert text.count('                model.open(url)') == 2
# Modify only the --fixture path. Real file import and renderer are left alone.
test = text.index('guard ProcessInfo.processInfo.arguments.contains("--fixture")')
idx = text.index('                model.open(url)',test)
text = text[:idx] + '''                model.open(url)
                for _ in 0..<160 {
                    if model.hasPicture && model.position >= 1 && model.duration > 0 { break }
                    try? await Task.sleep(for: .milliseconds(100))
                }
                guard model.playing, model.hasPicture, model.position >= 1 else { return }
                model.toggle()
                model.jump(to: 1.5)
                for _ in 0..<100 {
                    if !model.seeking { break }
                    try? await Task.sleep(for: .milliseconds(100))
                }
                guard !model.seeking else { return }
                try? await Task.sleep(for: .milliseconds(600))
                controls = false
                preset = 0
                applyPreset()
''' + text[idx+len('                model.open(url)'):]
text = text.replace('let movie = ProcessInfo.processInfo.arguments.contains("--8k") ? "wide" : "stereo"',
                    'let movie = ProcessInfo.processInfo.environment["TEST_MOVIE"] ?? "stereo"')
code = Path('tests/portraits/Camera.swift').read_text()
text = text.replace('    @State private var picking',code+'    @State private var picking')
text = text.replace('        .tint(mint)','''        .overlay {
            if preset >= 0 {
                Button(action: { preset = (preset + 1) % cameras.count; applyPreset() }) {
                    Rectangle().fill(Color.white.opacity(0.002)).frame(width: 64,height: 64)
                }.buttonStyle(.plain).accessibilityLabel("camera-\\(preset)")
            }
        }
        .tint(mint)''')
app.write_text(text)
