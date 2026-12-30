# 进度

最后更新：2026-12-25。基线：`main` 的 `7efecc1`（只有说明/提示词，无播放器代码）；本轮保留已有文件并按四阶段实现、测试、复核。随后 `git pull` 到审查提交 `cf82e4a`（`9f5f8cd` 的 `VRFlow-review.md` 与 `VRFlow-review.test.mjs`），按报告完成 A–H 修复并将应用/缓存版本更新到 1.0.1。再 `git pull` 到 `69a6128`（`f0556ff` 的 `VRFlow-review-2.md` 与 `VRFlow-review-2.test.mjs`），按第二轮报告完成 I–M 修复并将版本更新到 1.0.2。再 `git pull --ff-only` 到 `07d8e5e`（`c727ebf` 的 `VRFlow-review-3.md` 与 `VRFlow-review-3.test.mjs`），完成第三轮 N–S 修复并更新到 1.0.3；未跟踪的用户文件 `pnpm-lock.yaml` 保持未提交。随后 `git pull` 快进到 `30e6aed`（新增 `VRFlow-review-4.md`、`VRFlow-review-4.patch`、`VRFlow-review-4.test.mjs`），完成第四轮 T–W 修复并更新到 1.0.4；`pnpm-lock.yaml` 仍未提交。

## 总览

- [x] 1 · VR180 SBS 实播与数学校验
- [x] 2 · 投影、手势、界面与记录
- [x] 3 · 性能、PWA 和 Pages 配置
- [x] 4 · 审查、修复和回归

说明：阶段完成指代码与本地可执行验收完成；**iPhone 15 Pro 及以上 Safari/主屏幕真机、8K 解码/性能没有实测**，范围见下方未验证项，不能据桌面自动化推断为真机通过。

## 阶段 1 · VR180 SBS 实播与数学校验

- **已完成**：原生 ES Module + HTMLVideoElement + File API 的本地播放闭环；`URL.createObjectURL(file)` 源管理、选择文件/桌面拖放、`playsinline`/`webkit-playsinline`、用户手势与 `play()` 拒绝后的“轻触播放”、metadata/时间/seek/ended/error/换片、取消旧 rVFC 回调、释放旧 blob URL 与纹理。WebGL2 全屏三角形与片元逆投影：VR180 半等距柱状 + SBS LR/RL、单眼切换、标准直线透视与原始对照、位置/旋转约定、半 texel 防串眼、视场/捏合/鼠标拖动/滚轮/方向键/双击复位、暂停时视角调整与 seek 立即重绘、错误卡。
- **主要文件**：`index.html`、`css/style.css`、`js/config.js`、`js/camera.js`、`js/projection.js`、`js/renderer.js`、`js/shaders/vertex.glsl`、`js/shaders/fragment.glsl`、`js/player.js`、`js/main.js`。
- **验证命令与结果**：
  - `node tests/generate-fixtures.mjs --force`：生成 4 组原创图案与 6 个 MP4（H.264/AAC），全部成功。
  - `npm run test:unit`：46 项通过 / 0 失败（随阶段 2–4 扩充后的完整纯逻辑套件；包含相机符号、旋转顺序、16:9/90° 垂直视场 58.72°、VR180 中心/yaw45/pitch30、双眼/布局映射、越界/半 texel、VR360 接缝、鱼眼奇点/有效半径/圆心 0、校准 math、变速期望帧率等）。
  - 真实 Chrome 冒烟：`vr180-sbs.mp4` 经文件选择后 `pipelineActive`、`frameUploads` 增长、`sampleCenter()` 为白色中心标记；真实 shader 与解码帧参考在中心/yaw45/pitch30/离轴点最大像素差 ≤1（初测）。
  - 浏览器最终用例 `VR180 SBS real pixels...`、`Projection modes genuinely differ...`、`Aspect presets...`、`Shader parity...`、`Native container fullscreen...`、`Fullscreen...fallback` 均通过（详见阶段 4 回归）。
- **实测要点**：16:9、水平 90° 的垂直 FOV ≈58.7155°；未旋转 SBS LR 左/右眼中心命中整图 `(0.25,0.5)`/`(0.75,0.5)`；yaw 45 → eye-u 0.75；pitch 30 → eye-v 1/3；越界为背景色 `[5,8,14]` 不串眼；双线性参考与 `gl.readPixels` 在测试点一致；方向箭头/非对称图案验证无翻转/镜像。
- **未知/阻碍**：本机无 iPhone 真机；8K 硬件解码/纹理上传/帧回调未实测；音视频同步只由浏览器 `<video>` 管理，未做独立 A/V 漂移测量；不加载 HLS/DASH 分片网络源。
- **下一步**：进入阶段 2 的全投影/布局/手势/记录；真机按 TESTING.md 实测。

## 阶段 2 · 投影、手势、界面与记录

- **已完成**：
  - 投影与布局解耦：Flat、VR180、VR360、等距鱼眼（180° 预设 + 60–220° 自定义镜头 FOV）、Mono/SBS LR/RL/TB/BT、左/右眼；直线透视、柱面低畸变、原始对照三种观看模式实际不同；镜头圆心/有效半径/偏移/旋转/灵敏度/视角锁定/VR180 边界限制。鱼眼中心奇点、视场外/圆外为背景。
  - 显示：自适应舞台、16:9、21:9、4:3、1:1、9:16、铺满舞台；用实际显示宽高比重算射线，不拉伸。竖屏底部抽屉/横屏右侧抽屉，安全区、`100dvh`、DPR、44px 触控目标与可访问名称。
  - 手势与键盘：Pointer Events 单指/鼠标拖动、双指真实 CDP 触摸捏合、滚轮、方向键、`+/-`、空格；双击/双击画面复位；约 45ms 指数平滑。暂停 seek/视角立即用新帧重绘（时间码测试验证像素变化）。
  - 控制：播放/暂停、±10 秒、进度/总时长、0.5–2× 六档倍速、静音、单曲循环、A–B 区间循环、防误触触控锁、换片、断点续播、复位、原生容器全屏与 CSS 回退；无操作 3 秒自动隐藏，轻触恢复，抽屉打开时不隐藏。
  - 探测与记录：文件名关键词/比例建议，MKX 鱼眼、8K 仅作分辨率线索，2:1 显示“可能是 VR180 SBS 或 VR360 单目”的不确定与备选，允许覆盖并“采用自动建议”；IndexedDB 保存位置、投影/布局/眼别、镜头/校准、倍速、静音、画质、AB 等；刷新后重新选择同文件恢复，不同新文件不串配置；记录只包含局部采样指纹/元数据/配置，不含视频/URL/字节；增加 `js/mp4probe.js` 稀疏探测编码/容器帧率（仅调试与期望帧率用途）。
- **主要文件**：`js/detector.js`、`js/storage.js`、`js/gestures.js`、`js/main.js`、`index.html`、`css/style.css`、`js/mp4probe.js`、`tests/browser/helpers.mjs`、`tests/unit/*.test.mjs`。
- **验证命令与结果**：
  - `npm run test:unit`：46/46 通过，新增相机/投影/探测/记录/预算/自适应/变速期望帧率用例。
  - 浏览器：VR180 像素、投影模式、暂停时间码 seek、控制条/AB/循环、指针/键盘/锁定、自动隐藏、全屏回退、原生全屏、竖屏/DPR/双指触摸、横竖屏重排、拖放、十次换片、上下文/可见性、rAF 回退、播放拒绝/坏文件/模拟纹理上限、记录恢复/清空、不确定探测/手动覆盖、IndexedDB 不可用等均通过（最终为 25 项浏览器用例）。
  - 十次换片后：blob 创建 11、释放 10，仅最新 URL 存活；`liveTextures=1`、`texturesCreated>=11`、`texturesDeleted>=10`；最新源仍推进。
  - 记录重载：投影/布局/眼别/视角/鱼眼/校准/倍速/静音/画质从记录恢复，`manual=true`，位置约 6 s 恢复；新文件回到其自身探测默认值。清除确认取消/接受、数据库清空与重载均通过。
- **本阶段修复的问题**：探测组合规则（`SBS + RL`、`FISHEYE + 180` 不再误报冲突/冲突为 vr180）；AB 循环边界按播放只 seek 不 `play()` 的真实问题改为 seek 后继续播放；旧源 metadata 等待在 `sourcechange` 时中止。
- **未知/阻碍**：自动播放策略、音频路由、屏幕锁定中断和真实触摸惯性只能在真机确认；无 macOS Safari/Android Chrome 设备结论；HTTPS 局域网真机服务未在本轮部署。嵌入 MP4 spherical 元数据未解析。
- **下一步**：阶段 3 性能/ PWA/ Pages 文档；真机复核手势手感与安全区。

## 阶段 3 · 性能、PWA 与 Pages 配置

- **已完成**：
  - 帧调度：rVFC 优先（只预订一个回调、仅新呈现帧上传），无 rVFC 时 rAF + `currentTime` 变化才上传；暂停/seek 显式 capture；相机变化只 rAF 重绘。`texImage2D(..., null)` 每次源只分配一次，`texSubImage2D` 每新帧上传，RGBA8/Clamp/Linear；程序/VAO/VBO 跨源复用；无正常路径 CPU 读回/`getImageData`/同步 `getError`；切换源释放纹理/URL/调度器。`uploadVideo` 返回复用对象、`FrameInfo` 常量，减少每帧分配。
  - 画质预算（smooth/standard/hd/ultra 各自 DPR/高/像素上限）、独立于源纹理；auto 自适应滞回单元已测；优先用 MP4 容器 fps 作为期望帧率，播放恢复重置统计，避免暂停时长误降档；源纹理超出 `MAX_TEXTURE_SIZE` 有明确提示且说明降 Canvas 画质无效。
  - 默认隐藏调试面板：真实源尺寸/编码/容器 fps/rVFC 实测 fps/渲染 FPS/丢帧/Canvas/WebGL 版本与渲染器/纹理上限/投影/布局/眼别/观看投影/FOV/姿态/画质/纹理统计/上传与着色器 CPU 提交 EMA/瓶颈推断；GPU 耗时明确显示不可用。
  - PWA：`manifest.webmanifest`、192/512 any/512 maskable/180 apple-touch PNG 与 `icon.svg`（原创）；standalone、apple meta、`viewport-fit=cover`、`100dvh`、`.nojekyll`；版本化 `sw.js` 的 app-shell 缓存、relative scope/start_url/资源路径、旧 `vrflow-static-*` 缓存清理；仅白名单纯静态 GET，不含 Range/媒体/blob/数据；`/vr-player/` 子路径。README 补充运行、部署、主屏、调参、排错、兼容性与限制；未启用 Pages、未改仓库可见性。
- **主要文件**：`js/renderer.js`、`js/performance.js`、`js/player.js`、`js/shaders/*.glsl`、`manifest.webmanifest`、`sw.js`、`.nojekyll`、`assets/icons/*`、`tests/generate-icons.py`、`tests/generate-fixtures.mjs`、`tests/browser/pwa.test.mjs`、`README.md`、`ARCHITECTURE.md`。
- **验证命令与结果**：
  - 单测中的画质预算/自适应滞回全部通过；浏览器移动端 DPR3 检查 smooth≤720/standard≤1080/ultra≤2160 且 DPR 限制生效；原生容器全屏、CSS 回退、横竖屏重排通过。
  - PWA 2 项通过：manifest 图标真实尺寸；`/vr-player/` 下 SW scope/受控；缓存无媒体/测试/Query；模拟 1.0.0→1.0.1 后旧缓存删除；离线 reload 首页、离线选文件并出真实 WebGL 像素；页面全程仅同源静态资源与 blob 本地媒体、无 POST/外站请求。
- **说明**：测试服务器与 `npm run serve` 是开发/验收用；播放器运行本身无需 npm 或 Node。测试素材已随仓库提供；重新生成才需要 FFmpeg/libx264/aac。
- **未知/阻碍**：实际设备 GPU/8K 性能未测；真实 iPhone 上 Service Worker 缓存/安装/独立模式离线未测；自动画质调节仅在单测与桌面无头软件光栅里观察，未做同设备同素材真机对比。
- **下一步**：阶段 4 专项复核与回归；真机按 TESTING.md 测试并记录。

## 阶段 4 · 审查、修复和回归

- **验收执行**：按 `TESTING.md` 与 `prompts/02-review.md` 自查，并让独立审查子任务复核当前实现。已核对坐标方向/顺序、VR180/360/Fisheye 边界、半 texel、双眼污染、布局切换、rVFC/rAF/暂停重绘、纹理/源切换、上下文恢复、可见性、PWA 子路径/离线/升级/隐私、记录/存储失败。
- **独立复核结果**：独立只读复核复跑了 45 项单测（当时）并确认相机/投影符号、rVFC/rAF 主路径、纹理分配/翻转、Canvas 预算和 PWA 白名单无问题；提出 7 条有证据的问题，均在本轮修复或纠正文案，见下。
- **本轮修复/加固**：
  - AB 循环在 B 点按播放会只 seek 不启动：`togglePlayback` 改为 seek 后继续 `play()`，并由 AB 浏览器用例回归。
  - 快速换片时旧 `waitForMetadata` 可挂起：`MediaPlayer._waitFor` 监听 `sourcechange` 并以 AbortError 结束旧等待。
  - 帧调度回调对象与上传结果逐帧分配：改为冻结常量 info 与复用的 `uploadResult`。
  - 暂停时长污染自动画质窗口、rVFC 间隔离群拉低期望帧率：播放恢复重置统计，MP4 容器 fps 优先作为期望帧率；rVFC 源帧率仍作为实测显示。
  - **复核 #1 慢放误降档**：`expectedRenderFps(container/rVFC fps, playbackRate, 60)` 按倍速换算并以 60Hz 基线封顶，切换倍速时重置统计窗口；单测覆盖 0.5×/0.75×/2×，并手动在 480×270 复现对比（1× fps≈30/autoStep 2；0.5× fps≈15 时 autoStep 未下降，反而因健康窗口升到 3；输出尺寸不变）。
  - **复核 #2 非对称安全区漂移**：`layoutCanvas` 以 safeBox 的 offset/client 中心设置视口 left/top（`fill` 仍以舞台中心）；浏览器用 `59px 0 34px 0` 非对称 inset 验证 adaptive 视口 top=59/bottom=686、fill 仍从 0 到 720。
  - **复核 #3 零尺寸/上下文丢失误报纹理超限**：`sourceFits` 对 0 尺寸和 contextLost 返回 false 但调用方区分；`openSelectedFile` 对 `videoWidth/Height=0` 显示“没有可显示的视频画面”（新合成 `audio-only.mp4` 回归），上下文丢失期间换片只显示恢复等待并在 `restoreContext()` 后继续、不显示 `0×0/上限 0` 错误（新增浏览器用例）。
  - **复核 #4 隐私文案**：README 改为“文件名、播放进度与设置只保存在本机 IndexedDB，可清除；不向网络发送文件/文件名/截图/历史”，不再错误声称不记录文件名；记录仍不含视频/Blob/URL/字节。
  - **复核 #5 VR360 接缝过滤**：`sampleEyeTexture` 在单眼整数 texel 宽度时对首/末列做环绕双线性混合，V 仍按眼内半 texel clamp；新增高对比红/蓝接缝样本 `vr360-seam.mp4` 与参考镜像，中心像素实测红蓝混合（>90 两通道）并逐点匹配参考；测试参考改为实际像素中心 NDC（也修正了此前的参考精度）。
  - **复核 #6 鱼眼 lensCenter=0**：CPU `projectDirectionToEye` 改用有限数判断，不再用 `||` 把合法 0 当成未设置；单测断言 `(0,0)` 映射到 `(0,0)`，浏览器 fisheye 在圆心 (0,0) 时 CPU/shader 像素一致。
  - **复核 #7 GPU 计时文案**：改为“不可用（本项目未接入 GPU 计时）”，不再声称 WebGL 没有可用计时扩展；新增默认隐藏/指标内容/GPU 说明的调试面板浏览器用例，确认真实计数与 CPU 提交标签。
  - 额外：换片 `MediaPlayer.open` 后立即把新源 muted/rate/loop 重置为默认，避免等 metadata/记录读取期间短暂沿用上一片的音频/倍速状态。
  - 测试探针误用异步 `caches.keys()` 的 waitForFunction：PWA 升级检查改为 Node 轮询真实快照，确认旧缓存最终清理。
- **最终验收命令与结果**（本轮结束前执行，详见 `tests` 与测试输出）：
  - `npm test`：`test:fixtures` 跳过已有合成视频（可用 `--force` 重生成）；`test:unit` **46 通过 / 0 失败**；`test:browser` 在 `/vr-player/` 子路径真实 Chrome 中 **25 通过 / 0 失败**（Windows 11 + Chrome 159.0.8154.108 + Node 24.15，无头 SwiftShader）。
  - 用例清单：核心 23 项（VR180 像素与方向、投影三模式/VR360 接缝/高对比接缝/鱼眼、画面比例与不对称安全区、校准/布局/圆心 0、拖放、暂停 seek 时间码、传输/AB、手势/键/锁、自动隐藏、全屏回退、原生全屏、调试面板、手机 UI/DPR/双指、横竖屏、十次换片、上下文/可见性、丢失上下文时换片、rAF 回退、纯音频无视频轨、播放拒绝/坏媒体/模拟纹理上限、记录恢复/清空、不确定探测/覆盖、IndexedDB 不可用）+ PWA 2 项。
  - 桌面无头 Chrome 中的真实容器全屏经验证 `document.fullscreenElement === #stage`，Canvas/控制条仍在舞台内，隐藏 `<video>` 仅 1px 目标；CSS 回退模拟停用 `requestFullscreen` 后通过。
  - 桌面无头 `WEBGL_lose_context` 丢失/恢复、模拟 `document.hidden`、无 rVFC 降级、换片 10 次均通过；这些**不是** iPhone 真机锁屏/后台或 GPU 性能实测。
  - 追加兼容性抽查：在 Windows Edge 159.0.4402.78（`CHROME_PATH` 指向系统 msedge）通过 3 项子集——VR180 真实像素/方向/边界、暂停 seek 时间码重绘、`/vr-player/` 的 Service Worker 升级/离线/隐私；复核修复后再次通过，不是全量或真机结论。
- **阻碍与未验证项**：
  - 无 iPhone 15 Pro 及以上、Safari、主屏幕独立模式真机，因此无法给出 iPhone 播放、锁屏解锁/来电中断、动态安全区、全屏策略、音频路由、真实触摸惯性与 8K HEVC/H.264 30/60fps 结论；`TESTING.md` 对应项保持未勾选，待真机补测。
  - 8K 解码/纹理上限/上传/掉帧/发热没有真实测量；仅用 1024×512 H.264 合成素材及软件 WebGL 做正确性与生命周期回归。模拟 `maxTextureSize=512` 只验证应用提示分支，不是真实 8K 失败证据。
  - 独立复核另指出：即使 `MAX_TEXTURE_SIZE` 通过，8K RGBA8 纹理约 118 MB 仍可能分配失败/OOM；本项目只在实际上传错误时提示并继续等待下一帧，未做真机内存压力测试；自动 governor 对 VFR/高刷屏使用 60Hz 封顶是保守近似，未做真机高刷校准；这些作为剩余风险保留。
  - 不能替代 Safari/Android/macOS 设备测试；MP4 内嵌项目元数据未解析；HLS/DASH/MSE、AI 追踪/运镜、导出、NAS、字幕不在本轮。
- **下一步**：在有 HTTPS 的真机环境完成 TESTING.md 真机项，比较原生 `<video>` 与 WebGL 性能并记录设备/编码/分辨率/掉帧/发热；据结果再调 auto governor 阈值或 Safari 全屏/安全区细节。

## 阶段 5 · 审查报告 A–H 修复（1.0.1）

- **审查基线**：`git pull --ff-only` 到 `cf82e4a`，新增 [VRFlow-review.md](VRFlow-review.md) 与 [VRFlow-review.test.mjs](VRFlow-review.test.mjs)。修改前运行 `node --test VRFlow-review.test.mjs`：**0/9 通过、9 项均按预期在断言处失败**（A 记录静音前已出现 `unmutedTimes=[0,0.023]`；B 第二次 `play()` 未发生；C 6 次分配仍未暂停且 `pipelineActive=true`；D 中心宽高比 1.273；E 图标属性不切换；F 滑块停在 5 秒；G `[0.75,0.75]`；H `autoStep 2→3`；D2 柱面 116×90 / 80×42）。
- **逐项修复**：
  - **A 静音记录**：`openSelectedFile` 在 `media.open` 后先 `setMuted(true)` 再 `play()`；校验身份、恢复配置、发出保存位置 seek 之后才 `setMuted(state.muted)`。用 generation/`playerActive` 丢弃旧恢复任务；换片/返回首页不会沿用旧状态。
  - **B 手势与首帧**：`#playPrompt` 可见性不再被 `loading` 隐藏；`needsPlayGesture` 时 `togglePlayback` 与空格也允许加载期重试；中央入口直接重试 `media.play()`，成功后继续等 first frame/`loadeddata`，不再互相等待。
  - **C 显存失败**：Renderer 给 GL 错误附 `webglCode`/`outOfMemory`，`firstUploadChecked` 仅在首次上传校验 `NO_ERROR` 后置真；首次捕获与 rVFC/rAF 连续帧统一走 `handleUploadFailure`。`OUT_OF_MEMORY` 时暂停、停调度、释放纹理，显示“显存不足”错误卡与“重试渲染”按钮；普通上传错误同样停播，`no-frame` 仍是可恢复等待。新增 `errorRetryBtn`、`retryRendering()`，重试重新打开当前文件；新增浏览器回归（注入 OOM → 恢复 GL → 点重试 → 恢复出帧）。
  - **D/D2 柱面比例**：CPU/GLSL 柱面射线改为 `vec3(sin(angle), ndc.y * (hfov/2) / aspect, -cos(angle))`；垂直 FOV 与 VR180 `maxPitch` 使用 `atan((hfov/2)/aspect)`（直线透视仍用 `tan`）。新增柱面垂直 FOV/边界单测；独立 4° 球冠 GLSL 测试宽高差 ≤2 px。
  - **E SVG 图标**：新增 `setElementHidden`，对播放/暂停、静音/音量、进入/退出全屏 6 个 SVG 使用 `toggleAttribute('hidden')`，配合现有 `[hidden]{display:none!important}`。
  - **F 进度条**：新增 `seekDragging`；仅 pointerdown 后的主动拖动暂停同步，pointerup/pointercancel/change 恢复并回写当前时间；焦点不再冻结滑块，键盘输入保留；换片/回首页重置。
  - **G 平面缩放**：CPU/GLSL 的 Flat 虚拟平面固定按 90° 参考（`refTanH=1, refTanV=1/aspect`）contain 适配，FOV 只缩放射线，缩窄 FOV 真正放大；原始对照不变。
  - **H 自动画质**：`stats` 区分 `fps`（总绘制）、`videoFps == uploadsPerSecond`（新视频帧）、`redrawFps`；governor 只吃 `videoFps`，`cpuMs` 仅用着色器提交 EMA，并单独传 `uploadMs`；解码丢帧 `>1` 或上传 EMA `>8ms` 且输出提交未超阈值时窗口中性，不盲目降输出画质。新增 governor 中性窗口单测；调试面板显示“视频新帧/视角重绘”。
  - **版本与缓存**：`APP_VERSION`、`sw.js CACHE_VERSION`、`package.json/package-lock` 统一升到 **1.0.1**；PWA 测试改为从 `sw.js` 读取当前版本并与 `APP_VERSION` 校验，模拟下一 patch 升级（1.0.1→1.0.2）依旧断言旧缓存清理、离线重开与隐私请求。
  - **既有测试适配（未降标准）**：修正柱面垂直尺度后，原“平面三模式像素不同”测试的 5 个孤立点恰好落在同色背景；保留原有 5 点参考校验并增加 8×8 采样网格，仍用原 `>100` 差值阈值与 `assertChecksClose`（未删除/放宽断言）。新增单测 2 项（柱面 FOV/边界、governor 解码/上传中性）与浏览器 OOM 重试 1 项。
- **文档**：更新 [README.md](README.md)（静音加载、手势入口、柱面/平面公式、画质统计、显存错误、回归命令与版本行为）、[ARCHITECTURE.md](ARCHITECTURE.md)（射线公式、平面参考、垂直 FOV/边界、上传校验、OOM 路径、静音恢复顺序、统计/升降档、1.0.1 缓存）与本文件。
- **最终验证**（Windows 11 + Chrome 159 headless SwiftShader + Node 24.15；未做真机/真实 8K OOM）：
  - `node --test VRFlow-review.test.mjs`：**9 通过 / 0 失败**（基线 0/9）。
  - `npm run test:unit`：**48 通过 / 0 失败**（原 46 + 新增 2 单测）。
  - `npm test`：fixtures 跳过编码；单测 **48/48**；浏览器 **26/26**（原 25 + 新增 OOM 重试 1 项），全部通过。
  - 额外手工验证：临时用注入 `OUT_OF_MEMORY` 的 GL 错误钩子点击“重试渲染”后恢复播放（已固化为上述浏览器用例）；本轮未重跑阶段 4 的 Edge 3 项子集。
- **未验证/影响**：仍无 iPhone 15 Pro 及以上 Safari/主屏幕真机与 8K 解码/性能实测；显存失败为条件模拟（注入 GL 错误），不是实际耗尽显存；改动文件为 `js/main.js`、`js/renderer.js`、`js/camera.js`、`js/projection.js`、`js/shaders/fragment.glsl`、`js/performance.js`、`js/config.js`、`sw.js`、`index.html`、`README.md`、`ARCHITECTURE.md`、`PROGRESS.md`、`package.json`、`package-lock.json`、`tests/browser/core.test.mjs`、`tests/browser/pwa.test.mjs`、`tests/unit/camera.test.mjs`、`tests/unit/performance.test.mjs`。
- **下一步**：按 TESTING.md 在真实 iPhone/HTTPS 环境验证静音续播、拒绝后重试、全屏/前后台/音频路由与 4K/8K 解码、上传、掉帧、发热；真机内存压力下验证 OOM 提示与重试。

## 阶段 6 · 第二轮审查报告 I–M 修复（1.0.2）

- **审查基线**：`git pull` 快进到 `69a6128`，新增 [VRFlow-review-2.md](VRFlow-review-2.md) 与 [VRFlow-review-2.test.mjs](VRFlow-review-2.test.mjs)（保留 1.0.1 及以前的全部修改）。修改前 `node --test VRFlow-review-2.test.mjs`：**0/5 通过**，5 项均按预期在断言处失败：I 记录由 `{position:12,yaw:35,muted:false}` 变成 `{0,0,true}`；J 首次上传在 **1.725 s**；K 注入 2.5 s 后 74 次无效上传仍计成功、`paused=false`；L 已暂停但 `released=false, holding=true`；M 2.2 s 窗口 total 增 34、uploads 132、报告 59.98 fps（实际总帧约 15.45 fps）。
- **逐项修复**：
  - **I 加载期覆盖记录**：新增 `saveReady` + `saveReadyGeneration` 保存资格；`openSelectedFile` 在写入旧文件后立刻失效资格，只有当前 generation、仍然 `playerActive`、旧记录已读/校验、config 与静音和起播位置都生效后才置为可保存。`scheduleSave`/`saveRecordNow` 统一检查 `canSaveCurrent()`，覆盖定时、pause、goHome、切换文件、visibilitychange、pagehide、ended 等入口；等待期间换片/返回/隐藏舍弃本次临时状态。`saveRecordNow` 在 IndexedDB 写完后再次比较 generation，旧快照不会更新新文件的 `currentRecord`。正常加载后再调整视角/进度并退出仍保存新值。
  - **J 跳过片头**：将开片静音 `play()` 明确为有上限的预播（`PREPLAY_LIMIT_MS=350`，到点暂停），不再直接当成正式播放。读记录后正式起播位置明确为校验后的历史位置（限片尾前 0.5 s）或 0；先 `pause()` 并等待 seek 落定（2 s 上限），再恢复倍速/循环/静音，`formalStartPending` 等首帧成功上传后才正式 `play()`。`autoplayBlocked` 保留自动播放被拒后的轻触重试；`needsPlayGesture` 不再把预播“ended”误当用户结束。正常续播、片尾归零重开、2 秒短片在 3 秒记录延迟下都从 0 起播。
  - **K 首帧后 GL 错误漏报**：保留首帧同步 `getError()` 校验；之后每 500 ms 最多一次低频采样，不每帧同步查询。持续的 `INVALID_VALUE` 等错误使该次上传返回 `upload-error`，走既有 `handleUploadFailure`：暂停、停调度、释放纹理、错误卡和“重试渲染”。`CONTEXT_LOST_WEBGL`/`isContextLost()` 单独走上下文丢失，不显示渲染错误卡；失败的上传不计入 `frameUploads`。
  - **L 错误后仍持有唤醒锁**：`failPlayback` 在设置 `errorActive` 后、pause 事件被过滤前直接 `releaseWakeLock()`。`acquireWakeLock` 增加 pending 防重入，并在异步 `request()` 返回后再次确认 `playerActive`、当前 generation、`document.hidden`、`media.playing`、`errorActive`；不再需要的迟到锁立即 `release()`。
  - **M rAF 兼容帧率虚高**：`getVideoPlaybackQuality()` 可用且计数随播放推进时，`sampleStats` 用 `(totalVideoFrames - droppedVideoFrames)` 窗口增量给 `videoFps` 封顶（+1 fps 边界容差），`uploadsPerSecond` 保留原始上传次数；rAF 在无可靠计数时标注 `videoFpsEstimated=true`（调试面板显示“rAF 估算，帧计数不可用”），并跳过 auto governor，不让上传次数虚高升档；API 缺失或计数 1 s 不推进时停止轮询。实测本机 Chrome 的总帧计数按约 8 帧/250 ms 粗粒度更新，直接按计数门控上传会卡顿并经旧 rAF 用例证实（350 ms 内上传 <3），因此保留时间变化启发式上传，只修正统计口径；暂停 seek 的显式 capture、rVFC 主路径不变。
  - **版本与缓存**：`js/config.js APP_VERSION`、`sw.js CACHE_VERSION`、`package.json`/`package-lock.json` 统一升到 **1.0.2**（PWA 测试动态读取当前版本并模拟下一 patch）。
- **新增自动测试**：新增 `tests/browser/review2.test.mjs`（4 项）并加入 `test:browser` 脚本：等待记录期间换片/隐藏仍保原记录且之后编辑会保存；保存位置续播、片尾归零、3 秒延迟下 2 秒短片从 0 起播；致命错误后迟到的唤醒锁释放；无 `getVideoPlaybackQuality` 时标注估算。原 26 项浏览器用例与 48 项单测未删减、未放宽。
- **文档**：更新 [README.md](README.md)、[ARCHITECTURE.md](ARCHITECTURE.md)（预播/正式起播、保存资格、GL 错误低频采样、唤醒锁生命周期、帧率封顶/估算、1.0.2 缓存）、[TESTING.md](TESTING.md) 与本文件。
- **最终验证**（Windows 11 + Chrome 159.0.8154.108 headless SwiftShader + Node 24.15）：
  - `node --test VRFlow-review-2.test.mjs`：**5 通过 / 0 失败**（基线 0/5）。
  - `node --test VRFlow-review.test.mjs`：**9 通过 / 0 失败**（保留 A–H）。
  - `npm run test:unit`：**48 通过 / 0 失败**。
  - `npm test`：fixtures 跳过已有合成视频；单测 **48/48**；浏览器 **30/30**（原 26 + 新增 4，含 PWA 2 项），总耗时约 117 s，全部通过。
  - Edge 159.0.4402.78 核心 3 项子集（`CHROME_PATH` 指向系统 msedge）：VR180 像素、暂停 seek 时间码、PWA 子路径升级/离线 **3/3 通过**（非全量、非真机）。
- **未验证/影响**：仍无 iPhone 15 Pro 及以上 Safari/主屏幕真机，未实测播放/音频路由/锁屏与自动锁屏恢复；正式 `play()` 在异步读记录之后调用，若真机 Safari 因此拦截，会按既有“轻触播放”入口待用户手势（桌面自动化不能替代该验证）。GL `INVALID_VALUE` 为测试注入不是正常片源自发错误；唤醒锁为模拟对象，未测真实系统锁；8K 解码/显存压力/发热未测；rAF 计数策略只在 Chrome headless 验证，其他浏览器 API 差异属剩余风险。
- **改动文件**：`js/main.js`、`js/player.js`、`js/renderer.js`、`js/config.js`、`sw.js`、`package.json`、`package-lock.json`、`tests/browser/review2.test.mjs`、`README.md`、`ARCHITECTURE.md`、`TESTING.md`、`PROGRESS.md`。
- **下一步**：在真实 iPhone/HTTPS 上验证开片静音预播→定位→正式播放、自动播放被拒提示、慢 IndexedDB 下锁屏/切后台与返回、真机自动锁屏是否恢复；其余真机性能与 8K 项按 TESTING.md 保持未勾选。

## 阶段 7 · 第三轮审查报告 N–S 修复（1.0.3）

- **审查基线**：`git pull --ff-only` 快进到 `07d8e5e`，新增 `VRFlow-review-3.md` 与 `VRFlow-review-3.test.mjs`；保留 1.0.2 及以前全部修改和未跟踪的 `pnpm-lock.yaml`。修改前 `node --test VRFlow-review-3.test.mjs`：**0/6 通过**，逐项与报告一致——N `attempts:1, loading:true, ready:1, paused:true, prompt:false, active:false`；O `eligible:true, stored/t≈0.551`；P `unmutedPlaying:[0], stored≈0.917, yaw:0, muted:false`；Q `requests:1, releases:1, held:false, playing:true`；R `reported:1, uploads≈30.4, after:1`；S `dropped:18, reported≈30.99`（期望 ≤13.1）。
- **N · 慢首帧与停滞重试**：把「请求解码」和「已渲染首帧」解耦。位置确认并设置 `formalStartPending` 后，视频保持强制静音；`readyState` 只有 metadata 时也调用静音 `media.play()` 请求解码，正常路径由 `startPipeline` 在 `readyState>=2` 后接管；`maybeFinishFormalStart()` 只在首帧成功上传并绘制后清 pending、应用 `state.muted`（必要时正式 `play()`），因此等待期间不会提前出声。首帧未到超过 `FIRST_FRAME_STALL_MS=1800` 时设 `firstFrameStalled`，显示“重试取帧”可点入口，`retryFirstFrame()` 重新请求（播放中先 pause/请求 capture 再 play），成功后按原静音选择恢复；`togglePlayback`/空格允许在 formal pending/停滞状态操作，`userPausedBeforeStart` 记录用户主动暂停避免自动续播；`playrejected` 不再清掉 `formalStartPending`，手动手势重试仍能继续到首帧并应用保存静音。切片/返回首页清理 stall timer、pending 与 UI，generation 检查丢弃旧异步。换片时残留的 `wakeLockPending` 留给迟到锁自行释放，不拦新片（见 Q）。
- **P · 读取记录失败保护**：`LocalStore.getRecord` 保持「返回记录/null 表示成功」的旧调用接口，但 IndexedDB 抛错时改为记录 `lastError` 后重新抛出，让调用方区分「无记录」与「读取失败」。`openSelectedFile` 先检测并应用默认状态，捕获读取错误后进入 `showRecordIssue({kind:'read'})`：保持静音、`saveReady=false`、`errorActive=false`，弹出 `#recordIssueDialog`（重试读取 / 静音从头播放 / 返回首页并保留原记录）；`retryRecordIssue()` 用当前 generation，确认成功后重新应用旧记录配置与位置并走正常首帧/静音恢复；连续失败继续保留原记录和静音，`continueRecordIssue()` 才把 `state.muted` 设为 true 并从 0 开始，之后 `saveReady` 恢复；`goHome` 关闭对话框且因为 `canSaveCurrent()=false` 不覆盖旧记录。完全禁用 IndexedDB 的出厂路径仍按 `storeAvailable=false` 正常播放/投影（旧用例保持通过）。
- **O · 定位失败/超时不丢进度**：`positionAtStart` 改为 `ok` / `seek-rejected` / `timeout` / `mismatch` / `superseded`，`seeked` 后核验 `video.seeking=false` 与 `|currentTime-target|<=0.25 s`；2 s 超时是失败，不再返回 true；只有 generation 未变且仍 active 才处理。失败时 `startWithLoadedRecord` 走 `showRecordIssue({kind:'seek'})`，同样保持静音、不设 `saveReady`、原记录不动，对话框按钮为“重试定位 / 从头播放 / 返回首页”；重试期间再次失败保持对话框与记录；重试成功按原保存位置恢复；用户明确点“从头播放”才以 `startAt=0` 走正常首帧流程并允许保存，保留旧记录里的视角/静音等配置。`continueRecordIssue`/重试成功都清除问题状态，之后正常调整仍能保存。
- **Q · 唤醒锁按片源代次**：`wakeLockPending` 改为 generation 集合（`wakeLockRequestPending` 仍为集合非空的兼容布尔值），同代至多一个 pending；旧片挂起请求不再阻止新片发出自己的请求；旧请求迟到后用 generation/`playerActive`/`document.hidden`/`media.playing`/`errorActive` 校验并立即 `release()`；成功结束的旧请求在 finally 中重新检查当前片源并在需要时补申请，权限拒绝（未成功）不自动重试，避免无限循环。`releaseWakeLock`/pause/error/goHome/visibility 的释放路径保持不变。
- **R · rVFC 帧率不被辅助计数压低**：新增 `videoFrameDeliveries`，只在 `handleVideoFrame` 的新帧（非 `captured`）成功上传并 `renderNow` 后自增；暂停 seek 的 capture、相机/界面重绘、失败上传均不计。`sampleStats` 对 `scheduler.hasRVFC=true` 直接按该交付窗口计算 `videoFps`，不使用 `getVideoPlaybackQuality` 的上限、`videoFpsEstimated=false`；`uploadsPerSecond` 保持原始上传率；governor 仍使用真实 rVFC 新帧率并按既有条件判断。旧的 `statsPrev` 合成样本缺 `deliveries` 时回退到其 `uploads` 字段，兼容既有 H/S 回归。
- **S · rAF 兼容路径扣除丢帧**：fallback 且计数可靠时 `videoFps=min(deliveryFps, max(0,totalDelta-droppedDelta)/dt + 1)`（1 fps 边界容差、不把上传次数当新帧），`uploadsPerSecond` 独立；新增总帧/丢帧下降的 reset 检测及「播放中总帧计数不前进」的停滞检测（叠加 `scheduler.frameRateEstimated`）；API 缺失、计数停滞/回退时 `videoFpsEstimated=true`，报告用交付率作估算但跳过 governor。零丢帧、部分丢帧、计数器重置、停滞、API 不可用分别有浏览器断言；原有 M（0.5× rAF）与无计数估算用例保持通过。
- **界面/文案**：新增 `#recordIssueDialog`（重试、继续/静音从头、保留原记录返回首页）、`#firstFrameStalled` 状态与“重试取帧”提示（`#playPrompt` 的动态标签/无障碍名称），`updatePlaybackUi` 在强制静音阶段显示实际静音图标；`volumechange` 在 forced-mute 阶段不反写偏好状态；CSS 增加对话框按钮布局。`getState()` 暴露 `formalStartPending`/`firstFrameStalled`/`recordIssue` 便于回归。
- **版本、缓存与测试**：`js/config.js APP_VERSION`、`sw.js CACHE_VERSION`、`package.json`/`package-lock.json` 统一到 **1.0.3**；PWA 测试继续动态读取当前版本并模拟下一 patch（1.0.3→1.0.4）。新增 `tests/browser/review3.test.mjs` **12 项**并加入 `test:browser`：首帧停滞重试/不提前出声、等待期切片、等待期退出、重复点击、记录读取失败与重试后再保存、重复读失败后静音从头、拒绝定位/超时/重试、从头选择、唤醒锁拒绝不轮询、rVFC 停滞辅助计数、以及零丢帧/部分丢帧/计数重置/停滞/API 不可用的 rAF FPS 断言。更新 `README.md`、`ARCHITECTURE.md`、`TESTING.md` 与本节。
- **最终验证**（Windows 11 + Chrome 159.0.8154.108 headless SwiftShader + Node 24.15；无真机）：
  - `node --test VRFlow-review-3.test.mjs`：**6 通过 / 0 失败**（修复前 0/6）。
  - `node --test --test-concurrency=1 VRFlow-review.test.mjs VRFlow-review-2.test.mjs`：**14 通过 / 0 失败**（9 + 5，保留全部旧断言）。
  - `npm run test:unit`：**48 通过 / 0 失败**。
  - `npm test`：fixtures 跳过已有合成视频；单测 **48/48**；浏览器 **42/42**（原 30 + 本轮 review3 新增 12，含 PWA 2 项），全部通过（实测结果见下方验证摘要）。
- **未验证/影响**：仍无 iPhone 15 Pro 及以上 Safari/主屏幕真机；首帧停滞计时与“重试取帧”只在桌面无头 SwiftShader + 模拟挂起 `play()/readyState` 下验证；读取失败、seek 超时/拒绝、GL 错误、唤醒锁、权限拒绝均为测试注入，不代表真机存储/系统锁/8K 性能结论。iPhone Safari 若在异步读记录后才允许正式 `play()`，仍按既有“轻触播放”入口等待手势；读记录失败后自动播放策略与真机存储事务行为未实测。无 8K 解码/显存压力/发热数据；未重跑阶段 4/6 的 Edge 3 项子集。
- **改动文件**：`js/main.js`、`js/storage.js`、`index.html`、`css/style.css`、`js/config.js`、`sw.js`、`package.json`、`package-lock.json`、`tests/browser/review3.test.mjs`、`README.md`、`ARCHITECTURE.md`、`TESTING.md`、`PROGRESS.md`。
- **下一步**：在真实 iPhone/HTTPS 上验证慢首帧/首帧停滞重试（含暂停、切换、退出的真实手势）、读记录失败/定位失败对话框与静音从头、权限拒绝后的唤醒锁行为；其余真机项按 TESTING.md 保持未勾选。

## 阶段 8 · 第四轮审查报告 T–W 修复（1.0.4）

- **审查基线**：`git pull` 快进到 `30e6aed`，新增 `VRFlow-review-4.md`、`VRFlow-review-4.patch`、`VRFlow-review-4.test.mjs`；保留 1.0.3 及以前全部修改和未跟踪的 `pnpm-lock.yaml`。补丁尚未合入；工作区检出的补丁为 CRLF 而树内文件为 LF，`git apply --check` 对原补丁因行尾不匹配失败，使用内容相同、行尾规范为 LF 的临时副本检查通过后在当前代码上应用（未重复应用）。修改前 `node --test VRFlow-review-4.test.mjs`：**0/4 通过**，T/W/U/V 四项均在报告所述断言处失败。
- **T · 关闭连接后的读取重试**：`LocalStore.getRecord` 捕获到 `InvalidStateError` 且出错 `db` 仍是 `this.db` 时，只 `close()` 该连接并把 `this.db` 置空；其他连接/记录不受影响，读取失败仍重新抛出、不当作“没有记录”。下一次用户重试由 `open()` 新建连接并读回原记录续播。
- **W · 短横屏记录弹窗**：仅给 `.record-issue-dialog` 增加 `overflow-y: auto; overflow-wrap: anywhere;`，不改其他 `confirm-dialog` 或现有手势/静音策略；667×270 触摸视口下错误文本可换行、弹窗可纵向滚动到全部按钮，“返回首页（保留原记录）”可命中并点按，退出后 `playerActive=false` 且原记录保持。
- **U · 从头播放后的重试目标**：`retryRecordIssue()` 的 seek 分支把 `issue.startAt` 与 `issue.explicitRestart` 一并传回 `startWithLoadedRecord`；定位失败后选过“从头播放”时再次失败，后续重试仍请求 0（12→0→0），不再重新读取旧位置；首次正常续播失败后的重试仍回原位置。
- **V · 后台返回后的首帧检查**：`resumeFromForeground()` 在启动管线/请求 capture 后，若仍 `formalStartPending`、尚未 `firstFrameStalled` 且不是 `userPausedBeforeStart`，重新调用 `scheduleFirstFrameStallCheck()`；隐藏期间不设置 `firstFrameStalled`，用户主动暂停、已退出或已显示提示时不重排检查；点“重试取帧”后恢复真实取帧。
- **版本、缓存与测试**：`js/config.js APP_VERSION`、`sw.js CACHE_VERSION`、`package.json`/`package-lock.json` 统一到 **1.0.4**；PWA 测试动态读取当前版本并模拟下一 patch（1.0.4→1.0.5）。新增 `tests/browser/review4.test.mjs` **5 项**并加入 `test:browser`：T（另验证正常连接不被误清、新连接读回原记录）、U、V、V2（用户暂停不重排检查）、W（滚动点按退出后保留记录）。更新 `README.md`、`ARCHITECTURE.md`、`TESTING.md` 与本节。
- **最终验证**（Windows 11 + Chrome 159.0.8154.108 headless SwiftShader + Node 24.15.0；无真机）：
  - `node --test VRFlow-review-4.test.mjs`：**4 通过 / 0 失败**（修复前 0/4）。
  - `node --test --test-concurrency=1 VRFlow-review.test.mjs VRFlow-review-2.test.mjs VRFlow-review-3.test.mjs VRFlow-review-4.test.mjs`：**24 通过 / 0 失败**（9+5+6+4，旧断言未删减/放宽）。
  - `npm test`：fixtures 跳过已有合成视频；单测 **48/48**；浏览器 **47/47**（原 42 + 本轮 review4 新增 5，含 PWA 2 项），全部通过。
- **未验证/影响**：仍无 iPhone 15 Pro 及以上 Safari/主屏幕真机；关闭 IndexedDB 连接/InvalidStateError、较长错误文本、seek 拒绝、`play()` 挂起/`readyState` 仅元数据/页面隐藏均属测试注入或模拟，不代表真机存储、Safari 媒体或性能结论；`W` 的 667×270 为网页可用区域；未重跑阶段 4/6 的 Edge 3 项子集。README/真机部分保持“尚未实测”。
- **改动文件**：`js/main.js`、`js/storage.js`、`css/style.css`、`js/config.js`、`sw.js`、`package.json`、`package-lock.json`、`tests/browser/review4.test.mjs`、`README.md`、`ARCHITECTURE.md`、`TESTING.md`、`PROGRESS.md`。评审的 `VRFlow-review-4.*` 文件保持原文；未提交未跟踪的 `pnpm-lock.yaml`。
- **下一步**：按报告优先在真实 iPhone Safari 与添加到主屏幕模式分别试播本地 4K 与 8K 文件，记录起播耗时、旋转/锁屏返回恢复、音画同步、掉帧和发热；同时复验短横屏记录恢复弹窗、读取/定位失败重试与静音从头；其余真机项按 TESTING.md 保持未勾选。

## 阶段 9 · 真实 VR 影片实播排查与修复（1.0.6）

- **测试样本（仅存放于临时目录，不进入仓库）**：下载 5 份公开 VR 影片在本地真实 Chrome（桌面 1280×720 与移动触控 393×852 / 932×430）实播排查：`eagle-360.mp4`（2048×1024 H.264 25fps VR360 单目）、`video_180.mp4`（1920×1440 H.264 30fps，含 `st3d=2` 与 `sv3d/proj/ytmp` 的非 2:1 VR180 SBS）、`video_180_lefteyeonly.mp4`（960×1440 H.264 30fps VR180 左眼单目）、`MaryOculus.webm`（2048×1024 WebM 360° Half-SBS）、`metro-10s-709.mp4`（8192×4096 8K HEVC 29.97fps VR180 SBS，62.5 MB，本机 NVIDIA RTX 3060 Laptop GPU + Chrome ANGLE D3D11 实播约 28.1 fps / 上传 CPU 提交 EMA ~1.0 ms / 着色器 ~0.04 ms / `MAX_TEXTURE_SIZE=16384`），另以通用文件名副本 `VID_20260101.mp4` 核对无文件名线索时的行为。
- **记录并修复的 7 项可复现播放问题**：
  1. **窗口失焦/指针中断后手势卡死成捏合缩放**：在画面拖动期间触发 `window.blur` 或丢失指针捕获（无 `pointerup`）时，`GestureController.pointers` 残留旧指针，导致后续单指/鼠标拖动不再旋转视角（`yaw=0`）而是缩放 `hfov`。修复：`js/gestures.js` 增加 `reset()` 并监听 `blur`、`visibilitychange`（隐藏）、`lostpointercapture`，在切换文件/回首页/打开抽屉/锁定触控时一并复位。
  2. **同时开启单曲循环与 AB 循环时片尾附近跳回 0 秒**：当 `loop=true` 且 `abEnabled=true`、B 点临近片尾时，原生 `<video loop>` 先于 `ended` 事件把进度绕回 0 秒而非 `abA`。修复：`js/main.js` 新增 `hasActiveAbLoop()` / `effectiveNativeLoop()`，AB 循环激活期间关闭原生 `video.loop`，交由 `maybeEnforceAB` / `ended` 回到 `abA`。
  3. **加载期进度条误启用与切后台残留拖动目标**：`loadedmetadata` 后、`loading` 尚未结束（慢 IndexedDB 读取或定位前）时 `#seekBar` 已被解锁，点击可与开片流程竞态；拖动进度条期间切后台仅清空 `seekDragging` 而遗留 `dragTarget`/`resumeAfterDrag`。修复：新增 `syncSeekBarDisabled()` 与 `resetSeekDrag()`，在 `loading`/`errorActive`/`recordIssue` 期间禁用并拦截 `#seekBar` 指针与输入事件，切后台/换片/回首页彻底清空拖动状态并同步时间显示。
  4. **播完 `ended` 后回退进度仍残留中心遮罩**：播完显示 `#playPrompt`（“重新播放”）后，点 `-10s` 或点击 `#seekBar` 回退到片中暂停查看画面时，`needsPlayGesture` 未清除，导致中央大按钮持续遮挡画面（点击 `#seekBar` 在长片 seek 期间还会滞留“重新播放”文案）。修复：`seeking` 与 `seeked` 事件在 `!autoplayBlocked && !video.ended` 时立即清除 `needsPlayGesture` 并刷新 UI，同时保留自动播放被拒时的轻触播放提示。
  5. **真实 VR 影片单眼误切半与 MP4 空间元数据未解析**：`video_180_lefteyeonly.mp4`（960×1440）原被猜成 `VR180 · SBS LR`，把单眼画面硬切成左半边丢失主体；含 `st3d=2`/`sv3d` 的 `video_180.mp4`（1920×1440）因非 2:1 被降级为“不确定”。修复：`js/mp4probe.js` 稀疏解析 `moov` 中的 `st3d`、`sv3d`（`equi` 边界区分 VR180/VR360、`ytmp`/`mshp`）与 `GSpherical` UUID XMP（不读 `mdat`，启动期限时 400 ms 并行探测）；`js/detector.js` 支持内嵌空间元数据并识别 `lefteyeonly`/`righteyeonly`/`单眼` 为 `mono`；调试面板新增“空间元数据”行。
  6. **“人物观影”预设按钮状态不同步**：启用“人物观影 · 柱面 125° · 4:3”后，再点复位视角、手动修改观看模式/FOV/比例或返回首页，按钮仍停留在“撤销人物观影”且 `beforeCinema` 残留。修复：新增 `syncCinemaPresetUi()` / `clearCinemaPreset()`，在手动改参、`resetView()`、换片与 `goHome()` 时同步清除预设撤销态，同时保持连续两次点击可撤销的行为。
  7. **开启“视角锁定”后轻触呼出控制条反复弹锁定提示**：原先在 `viewport` 的 `pointerdown` 直接弹“视角已锁定”提示，仅轻触屏幕呼出控制栏也会触发。修复：`GestureController` 区分单次轻触与实际视角编辑尝试（拖动 >5px、捏合、滚轮、双击），仅在尝试改视角时弹提示。
- **版本与缓存**：`js/config.js APP_VERSION`、`sw.js CACHE_VERSION`、`package.json`/`package-lock.json` 同步升至 **1.0.6**。
- **新增测试**：`tests/unit/mp4probe.test.mjs`（3 项：`st3d`+`sv3d equi` VR180/VR360、`GSpherical` XMP）、`tests/unit/detector.test.mjs` 新增 2 项（单眼命名、MP4 空间元数据）、`tests/browser/playback-audit.test.mjs`（6 项覆盖全部 7 个问题的浏览器回归）并加入 `test:browser`。
- **最终验证**（Windows 11 + Chrome + Node）：
  - `npm test`：fixtures 跳过已有合成视频；单测 **53/53**（原 48 + 新增 5）；浏览器 **55/55**（原 49 含 `touch-review5` 2 项 + 新增 `playback-audit` 6 项），0 失败。
  - `node --test --test-concurrency=1 VRFlow-review.test.mjs VRFlow-review-2.test.mjs VRFlow-review-3.test.mjs VRFlow-review-4.test.mjs`：**24/24 通过**，0 失败。
  - 临时目录 5 份真实 VR 影片复测脚本：`video_180_lefteyeonly.mp4` 正确识别为 `VR180 · 单目` 并完整显示主体画面；`video_180.mp4` 经 `st3d / sv3d` 识别为 `strong`；8K HEVC `metro-10s-709.mp4` 与 `eagle-360.mp4`、`MaryOculus.webm` 均零 `pageErrors`/`consoleErrors`。
- **未验证/剩余限制**：仍无 iPhone 15 Pro 及以上 Safari/主屏幕真机结论；8K HEVC 实播数据来自本机 Windows RTX 3060 桌面 Chrome，不可外推为 iPhone 发热/掉帧表现；对于完全无文件名线索且无内嵌空间元数据的 2:1 影片（如 `MaryOculus.webm` Half-SBS 360°、剥离关键词的 `eagle-360.mp4`），仍需用户在设置中手动确认/切换。
- **下一步**：在真实 iPhone Safari 与主屏幕独立模式下按 TESTING.md 补测真机播放、8K 性能与安全区。

## 阶段 10 · 1.1.0 全面升级（第六轮修复、核心投影重构、取景/鱼眼/预设/进度条与实帧量化对比）

- **阶段一 · 第六轮评审修复（`b4f79f2`）**：显式持久化 `record.formatSource`（`auto`/`manual`），旧版 `auto` 记录在面对更可靠的新版建议时自动升级投影/布局/眼别且完整保留进度、静音与视角，手动记录不被覆盖，保存不再用“不同于建议”反推手动；每次开片仅创建 1 次 `probeMp4` 任务，超过 400 ms 时先放行播放，结果返回后按 generation 刷新建议/置信度与一键应用提示而不中途强切；`st3d mode 3` 标为 `customStereo`、`mshp`/`ytmp` 标为 `unsupportedMesh` 降级不确定、`GSpherical` 缺失 `CroppedAreaImageWidthPixels` 不再误判 VR180、文件名与内嵌元数据冲突标记 `conflict` 并降级不确定。`VRFlow-review-6.test.mjs` **9/9 通过**（修复前 2/8）。
- **阶段二 · 核心投影重构（`b7f7613`）**：将 CPU（`js/camera.js`、`js/projection.js`）与 GPU（`js/shaders/fragment.glsl`、`js/renderer.js`）统一拆分为 `屏幕坐标 → 输出投影逆变换 → 相机旋转 → 输入镜头投影 → 单眼校准 → 源采样`。保留 Rectilinear（上限 130°）、Cylindrical（上限 165°）、Raw，新增独立 **General Panini**（可调 `paniniD∈[0,2]`、`paniniSqueeze∈[0,1]`，上限 165°，处理 `d>1` 有效域无奇点/折叠）与 **Stereographic**（全画面局部共形，上限 165°）。评估实验性混合投影后，因 Panini `d∈[0,2]` 与 Stereographic 已分别实现水平全宽与全画面 1.000 共形，分段混合引入过渡区各向异性拐点且无实测优势，按要求不强行加入正式版。
- **阶段三 · 取景策略与视区工具（`18fb2f5`）**：新增完整场景 / 智能适配 / 沉浸全屏 3 种取景策略、一键查看完整单眼（可撤销）、快速切比例、顶部实时 `H/V FOV` 读数、源/单眼/输出/可用舞台几何摘要与可开关单眼视区小地图（纯 CPU `computeViewportCoverage` 映射轮廓，无逐帧像素读回）。
- **阶段四 · 鱼眼光学模型与校准（`ec88d09`）**：新增 4 种鱼眼输入镜头模型（Equidistant、Equisolid Angle、Stereographic、Orthographic）及 `lensCrop` 有效裁剪范围，4 种模型全部通过 GPU/CPU 像素对照；支持左右眼独立校准与一键复制到另一眼；新增按需低分辨率黑边圆域估计（`js/calibration.js`，最多采样 240px 宽，输出置信度、预览与撤销，明确提示黑边不能单独证明镜头光学模型）。
- **阶段五 & 六 · 一键观影预设与进度条预览（`7aa0113`）**：新增 5 套一键观影预设（标准电影 Panini 120° 16:9、人物自然 Stereographic 110° 4:3、广角观影 Panini 145° 16:9、完整场景 Cylindrical 160° 1:1、原始对照），支持播放中即时切换、撤销、逐片记忆与设为本地新片全局默认（`localStorage`），保留既有 `#cinemaPreset` 兼容测试。保留 1.0.5 单次主视频定位拖动逻辑，新增进度条浮窗时间预览、≤4K 按需单解码器 250ms 合并缩略图（>10MP 如 6K/8K 或低内存自动降级纯时间预览）、松手优先主视频定位、260ms 定位状态提示与 4.5s 解码超时自动重试。
- **阶段七 · 真实画面对比与量化指标**（Windows 11 + 桌面模拟移动 Chrome DPR 3：`932×430`、`430×932`、`393×852`、`852×393`，非 iPhone 真机；素材含 8K HEVC `metro-10s-709.mp4`、真人 `video_180.mp4`、`eagle-360.mp4`、`video_180_lefteyeonly.mp4` 及仓库合成校准网格，全部同帧与 1.0.6 基线 PNG 哈希不同）：
  - **A 类（同水平视场角 120°、同 16:9 比例对比畸变）**：
    - `Rectilinear 120°`：中心 1.000 → 50% 半宽 **1.323** → 75% **1.639** → 90% **1.852**（面积放大 **6.35×**），四角 1.740（5.27×）。
    - `Panini 120° (d=1.0, sq=0)`：中心→50%→75%→90% 水平轴全线 **1.000**（面积仅 **1.61×**，较 Rectilinear 降低 75%），所有竖直线保持笔直；四角 1.159（启用 `sq=0.35` 进一步降至 **1.103**）。代价：水平线在上下边缘轻微弯曲。
    - `Stereographic 120°`：中心、50%、75%、90% 与四角全画面 **1.000**（零局部人物脸部/身体拉伸），面积放大 1.61×（四角 1.50×）。代价：边缘竖直线略微内弯。
    - `Cylindrical 120°`：水平轴 1.000（面积 1.00×），四角 1.061；代价：水平线弯曲较明显，适合超广角全景。
  - **B 类（同中心主体大小 = Rectilinear 90° 的中心角倍率 32.23°/单位，对比可见范围）**：
    - `Rectilinear 90°`：H 90.0° / V 58.7°，源覆盖率 **18.8%**，90% 边缘拉伸 **1.345×**（面积 2.44×）。
    - `Panini 106.3° (d=1)`：H **106.3°** / V 58.7°，源覆盖率 **23.4%**（**+24.5%** 可见面积），90% 边缘拉伸 **1.000×**（面积 1.45×）。
    - `Stereographic 106.3°`：H **106.3°** / V **62.8°**，源覆盖率 **23.4%**，全画面拉伸 **1.000×**。
    - `Cylindrical 114.6°`：H **114.6°** / V 58.7°，源覆盖率 **25.0%**（**+33%**）。
  - **桌面 Chrome 实播与定位耗时（932×430 DPR 3，Panini 120° 标准电影预设）**：
    - `video_180.mp4`（1920×1440 H.264）：30.0 fps，上传 CPU EMA 0.42 ms，着色器 CPU EMA 0.03 ms，缩略图启用，松手到目标帧上传 **152 ms**，GPU 耗时：不可用（未接入 GPU 计时）。
    - `metro-10s-709.mp4`（8192×4096 8K HEVC）：30.0 fps，上传 CPU EMA 0.45 ms，着色器 CPU EMA 0.08 ms，自动降级纯时间预览（`canThumb=false`），松手到目标帧上传 **195 ms**。
- **未验证/剩余限制**：仍无 iPhone 真机 Safari / 主屏幕独立模式实测；MP4 `mshp`/`ytmp` 非线性网格坐标解析留待后续小版本（当前明确标不确定并提示手动回退鱼眼/原始对照）；本轮按要求暂不部署 GitHub Pages，仅推送 `main` 等待下一轮独立评审。

## 验证结果摘要

| 命令 | 实测结果 | 环境/备注 |
| --- | --- | --- |
| `node --test VRFlow-review-4.test.mjs` | 4 通过，0 失败 | 第四轮 T–W 回归；修复前基线 0/4 |
| `node --test VRFlow-review-3.test.mjs` | 6 通过，0 失败 | 第三轮 N–S 回归；修复前基线 0/6 |
| `node --test --test-concurrency=1 VRFlow-review.test.mjs VRFlow-review-2.test.mjs VRFlow-review-3.test.mjs VRFlow-review-4.test.mjs` | 24 通过，0 失败 | 第一至四轮 A–W 回归；旧断言未删减/放宽 |
| `node --test VRFlow-review-2.test.mjs` | 5 通过，0 失败 | 第二轮审查 I–M 回归；修复前基线 0/5 |
| `node --test VRFlow-review.test.mjs` | 9 通过，0 失败 | 审查报告 A–H/D2 回归；修复前基线 0/9 |
| `npm run test:unit` | 68 通过，0 失败 | Node；含 Panini/Stereographic/4 鱼眼模型/校准/探测/记录/策略 + `fast-seek` 同步点与定位策略 |
| `npm test` / `test:browser` | 68 单测 + 57 浏览器用例通过，0 失败 | Windows 11 Chrome；测试服务器 `/vr-player/`（含 `projections-v11` 与 `fast-seek`） |
| `node --test --test-concurrency=1 VRFlow-review.test.mjs VRFlow-review-2.test.mjs VRFlow-review-3.test.mjs VRFlow-review-4.test.mjs VRFlow-review-6.test.mjs` | 33 通过，0 失败 | 第一至四轮 + 第六轮独立评审全量回归 |
| Edge 159 核心子集 | 3 通过，0 失败（阶段 6 曾重跑；阶段 7、8 未重跑） | Windows Edge 159.0.4402.78；仅 VR180 像素、暂停 seek、PWA 子路径 |
| `npm run test:fixtures` | 已有合成视频时跳过编码；`--force` 可重生成 | FFmpeg libx264/aac；样本非用户媒体 |
| 人工/独立复核 | 第四轮 T–W 已按上文修复并回归；关闭 IndexedDB 连接/长错误/seek 拒绝/首帧停滞/页面隐藏为测试注入或模拟，无伪造真机结论 | 尚未真机 |

## 文件与交付说明

- 交付入口：[README.md](README.md)、[index.html](index.html)、[ARCHITECTURE.md](ARCHITECTURE.md)、[TESTING.md](TESTING.md)、[sw.js](sw.js)、[manifest.webmanifest](manifest.webmanifest)、[.nojekyll](.nojekyll)，源码在 `js/`、`css/`、`assets/icons/`，测试和合成素材在 `tests/`。
- 不修改仓库可见性、不自行启用 Pages、不上传用户媒体/密钥/本地记录；用户明确要求上传后，本轮代码提交并推送到现有 `origin/main`（不启用 Pages）。

## 合入本地进度条定位分支（`codex/fast-local-seek` → `main` 1.1.0）

已审查并合并 `origin/codex/fast-local-seek`（原基于 `36e1add` / 1.0.7）至 `main`（1.1.0）：
- 保留 `js/mp4probe.js` 的 `stss`/`stts`/`ctts`/`elst` 稀疏关键帧索引与 `dragPosition`、`js/player.js` 的可选原生 `fastSeek`、`seekMode`（`auto`/`exact`/`fast`）持久化与设置项、以及已绘制帧轻量缩略图缓存（`scrubFrames`）。
- 解决与 1.1.0 的冲突与细节整合：保持版本/SW 缓存为 `1.1.0`；将重复的 `#scrubPreview` 合并进单一 `#seekPreview` 气泡（优先命中 `scrubFrames` 零解码缓存，未命中时先隐藏旧画布再按条件回退到 4K 以下按需缩略图或纯时间预览）；保留 `beginSeekSettle` 超时自动重试与松手后立即显示“正在定位画面…”；补充 `glCanvas` 尺寸为 0 时的防除零守卫与 `failPlayback` 缓存清理。
- 合入后在 Windows 11 Chrome 实测：`npm run test:unit` 68/68、`npm run test:browser` 57/57、全部 5 套评审回归 `VRFlow-review{,-2,-3,-4,-6}.test.mjs` 33/33，合计 158/158 通过，0 失败。
- 8K 单独对照记录（源分支）：本地 7680×3840、12 fps、每秒一个关键帧、9 秒合成 H.264 MP4，横屏 932×430 DPR 3 暂停态 10 点交错测试，到 `seeked` 中位数 1578.5 ms → 948.5 ms，到 WebGL 绘制提交中位数 3060 ms → 2637 ms，最大关键帧偏差约 0.45 秒。
- 剩余限制：仍缺少 iPhone Safari、主屏幕 PWA、长 HEVC、无 `stss` 媒体与原生 `fastSeek` 的真机实测。

## iOS 原生分支 · VRFlow 0.1.0

1. 从 main 的 ee8e5f1 新建 ios-native。保留网页和部署配置。在原生工程引入 Metal 与 C++ 共用的投影实现，覆盖左右对称、长边视野、俯仰和鱼眼边界。
2. 加入 AVFoundation 文件播放和 Metal 双平面纹理显示，支持 VR180、等距鱼眼、原片对照和手势调整。本地从 7680×3840、12 fps 的合成办公室 H.264 样片抽取一帧，用同一投影头文件在 CPU 上检查居中取景和上下方向。未上传样片，不能据此估算手机帧率。
3. 加入可点按的时间轴、预览节流、松手定位、播放状态恢复、诊断和省电开关。独立的 Swift 测试覆盖连续 300 次输入、丢弃过期回调和首尾边界。
4. 加入 iPhone Release 构建、未签名 IPA 打包、Windows 安装说明和[真机检查表](ios/README.md)。首次完整构建发现与 UIView.frame 重名，已修复。

本地运行 `c++ -std=c++17 -Wall -Wextra ios/Tests/projection.cpp -o /tmp/projection && /tmp/projection`、`bash -n ios/build.sh` 和 `git diff --check` 均通过。

[构建 52582196333](https://github.com/zjt485/vr-player/actions/runs/52582196333) 在 macOS 15、Xcode 16.4 上通过投影和 Swift 定位队列测试，`bash ios/build.sh` 成功生成 arm64 Release 包，检查了可执行文件架构、Info.plist、default.metallib 和 ZIP 完整性。代码为 83ad07b。[下载本次未签名安装包](https://github.com/zjt485/vr-player/actions/runs/52582196333/artifacts/18171086784)，解压得到的 VRFlow.ipa 的 SHA-256 为 `df95d401bef54e47e88a57279c8f35ad79ceb37340b77220b0ea09b38b16d7e0`。产物保留 14 天。

下一步是个人签名安装后，实测同一台 iPhone 上的原片、VR180 和鱼眼模式。未验证实际安装、长 HEVC 播放、真机拖动延迟、温度和内存峰值。没有合并 main 或变动 Pages。

## 2026-12-30 · iPhone 15 Pro 模拟器

- [测试记录和复跑方法](ios/SIMULATOR.md)。建立独立工作流。iOS 18.6 的常规与 8K 播放均通过，选择器旧检查过早失败，查看录屏后改用实际控件等待。
- [最终回归 52682850321](https://github.com/zjt485/vr-player/actions/runs/52682850321) 在 iOS 26.2、Xcode 16.4 上全部 4 项通过，检查 26 张截图。8K 16 秒合成片完成 8 次暂停定位及恢复，另有界面启动、选择器、环视缩放、拖动、横竖屏和左右眼投影检查。本轮没有修改播放器运行代码。
- 下一步是真机从外部文件选择实际长片，测 HEVC、拖动耗时、边缘形变、长时发热和内存。模拟器结果不作为真机性能承诺。

## 2026-12-30 · 真人素材的边缘畸变

- [原生测试 52701788472](https://github.com/zjt485/vr-player/actions/runs/52701788472) 在 iPhone 15 Pro 模拟器、iOS 26.5 上通过。[原始截图](https://github.com/zjt485/vr-player/actions/runs/52701788472/artifacts/18220288532) 保留 14 天。两段各 7 秒，每段暂停后拍摄 8 个视角。片源和改编说明见 [credits.txt](tests/portraits/credits.txt)。
- 在仓库根目录执行 `python tests/analysis/portrait_metrics.py 解压目录/screens > metrics.csv`（依赖见 ARCHITECTURE.md）。保持 118° 视野，从脸部居中水平转动 49°。相对中央参考，红毯男子和街头女士的脸部局部宽高比分别增加约 49.9% 和 38.6%（压缩 0%），3.3% 和 4.5%（默认 85%），0.0% 和 1.8%（100%）。默认档改用三个取样半径，结果范围为 3.0% 至 3.3% 和 4.3% 至 4.9%。
- 默认档的红毯区域横向放大 26.9%、纵向放大 22.9%，街头区域横向放大 24.4%、纵向放大 19.1%。100% 仍有约 23% 至 24% 的横向放大。默认档再上仰 13° 时，街头样本靠近右下角，局部两轴夹角偏离直角约 7.6°。
- 这次只增加测试。红毯片的镜头元数据未核实，保留原比例上下补边。街头片取自 360° 全景右半球。单目输入适合比较同一人物同一帧在不同位置的变化。下一步用已知投影的双目近景在真机上连续横移，复核边角放大、倾斜和动态变化。不能据本次测试判断 8K 真机流畅度。

## 2026-12-30 · 五段真人投影回归

- ef53bb0 将默认边缘压缩改为 100%，保留 85% 旧默认。新增三段会议视频。[构建及投影、定位测试](https://github.com/zjt485/vr-player/actions/runs/52710129748) 成功生成未签名 IPA。[常规模拟器回归](https://github.com/zjt485/vr-player/actions/runs/52710129733) 在 iOS 26.2 通过 4 项。
- [人物测试](https://github.com/zjt485/vr-player/actions/runs/52710129727) 在 iOS 26.5 的 iPhone 15 Pro 模拟器通过。按 ARCHITECTURE.md 的命令分析 40 张截图，共 120 次局部匹配。118° 下水平转动 49°，按主取样半径，红毯、街头、办公、合影、会议的局部横向尺寸相对各自中央变化依次从 +26.89%、+24.43%、+26.15%、+27.14%、+27.15% 变为 +0.07%、+0.71%、+0.59%、−0.01%、+0.05%。侧边局部宽高比变化绝对值均低于 0.2%。再上仰 13°，最大局部斜切从 7.56° 降到 0.083°，最大纵向放大仍有 4.13%。
- 样本含侧脸和后脑，统计的是局部画面。每段只对一帧做定量比较。下一步检查实际双目近距离人物横移、高纬度、长片发热和真机解码。未修改网页或部署。
