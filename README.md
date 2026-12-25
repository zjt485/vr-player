# VRFlow · iPhone 本地 VR 播放器

VRFlow 是一个**纯静态、无构建步骤、无后端、无上传**的本地 VR 平面播放器。它用原生 ES Modules、HTMLVideoElement、WebGL2 和 GLSL，把手机或电脑上的视频文件投影到 Canvas；默认先尝试 **VR180 半等距柱状 + 左右双目（SBS LR）**，也可手动覆盖为 VR360、等距鱼眼、平面视频及各种双目布局。

视频只通过 `URL.createObjectURL(file)` 交给本机 `<video>` 解码。应用不读取整片视频进入内存，不向网络发送文件、文件名、截图或播放历史。文件名、播放进度与画面设置只保存在本机 IndexedDB 的本地记录中，可随时清除；仓库里只有原创的合成测试素材。

> 当前自动化验收在 **Windows 11 + Chrome 159（无头，软件 WebGL）** 和 Node 24 上通过；Edge 159 上另通过核心像素、时间码 seek 与 PWA 子路径 3 项子集。iPhone 15 Pro 及以上 Safari / 主屏幕独立模式的真机播放与 8K 性能**尚未实测**，详见[进度](PROGRESS.md)与[验收清单](TESTING.md)。

## 立即运行

应用本身没有 npm 运行时依赖，也不需要框架或打包。只做本地预览时：

```powershell
npm install          # 仅安装测试/本地服务器工具；运行播放器本身不需要
npm run serve        # http://127.0.0.1:4173/vr-player/
```

- 建议使用 Node 20+（本次在 Node 24.15 上验证）。`npm run serve` 会把仓库根目录挂在 `/vr-player/` 子路径，等价于 GitHub Pages 的项目路径。
- 也可以使用任意静态文件服务器，但请保留 `/vr-player/` 子路径。**不要直接双击 `index.html` 用 `file://` 打开**：ES Modules、Service Worker 与 PWA 需要 HTTP(S)。
- **iPhone 真机**：在同一局域网用 HTTPS 静态服务器访问 `/vr-player/`（Service Worker 和“添加到主屏幕”要求安全上下文）；或者部署到你自己的 HTTPS Pages 后再访问。当前仓库尚未启用 Pages。
- 打开后点“打开视频”，或在桌面把视频拖进页面。首次播放若被浏览器自动播放策略拦截，会显示“轻触播放”按钮；即使首帧尚未就绪，这个重试入口也保持可点。新文件先做有上限的静音预播（保留开片手势的自动播放许可），读完身份与本地记录、先定位到保存位置或 0、应用保存的静音选择后才显示首帧并正式出声；不会因为读本地记录较慢而跳过片头。

## 使用

- **打开与换片**：首页大按钮、拖放、播放页右上角“换片”；返回首页会停止当前文件并保存进度。没有账户、没有云端列表。
- **视角**：在画面上单指/鼠标拖动；双指捏合或鼠标滚轮缩放；双击/双击画面复位（yaw、pitch、roll 与 FOV）；设置里也可精确调滑块。方向键微调，`+` / `-` 调视场角，空格播放/暂停（焦点在表单控件或菜单时不抢键）。
- **播放**：播放/暂停、快退/快进 10 秒、进度条、倍速 0.5/0.75/1/1.25/1.5/2×、静音、单曲循环、A–B 区间循环、复位视角、全屏。系统音量由实体音量键控制；网页只提供静音切换。进度条只在主动拖动时暂停跟随播放，松手/取消/确认后恢复，键盘操作保留。
- **锁定**：锁头按钮开启“触控已锁定”，隐藏控制条并阻止画面手势/按键误触；轻触顶部“解锁”恢复。设置里的“视角锁定”只锁定视角操作，不阻止按钮复位。
- **沉浸**：优先请求整个播放舞台元素全屏（Canvas 和控制条都在舞台内，永远不会调用原始 `<video>` 全屏）；容器全屏不可用时使用 CSS 固定定位铺满可用视口，并适配安全区。
- **自动隐藏**：播放中无操作 3 秒隐藏顶部和底部控制条；轻触画面恢复；打开设置抽屉时不隐藏；暂停时不会隐藏。
- **本地记录**：仅保存在当前浏览器 IndexedDB，包含文件名、播放位置、投影、布局、眼别、镜头参数、视角、倍速、静音、画质、A–B 设置等；不存视频、不存 Blob URL，不向外发送。刷新后在首页“重新选择文件并继续”，选中同一文件即可恢复进度和配置。读取记录/定位完成前不会保存临时状态：期间返回首页、换片或隐藏页面会保留原记录。设置或首页底部“清除全部本地记录”可清空 IndexedDB 记录。
- **格式识别**：依据文件名关键词和实际宽高比给出建议；不确定时会明确标记“不确定”，可在设置里覆盖。2:1 且无关键字会先建议 VR180 SBS，同时提示也可能是 VR360 单目；1:1 会提示投影/布局不确定。手动设置会按文件恢复，不会在新文件上乱套用；点“采用自动建议”可回到识别结果。识别只看文件名、文件尺寸/宽高比及浏览器可用的元数据；当前没有解析 MP4 内嵌的球形投影元数据。

### 支持的投影与布局

| 项 | 选项 |
| --- | --- |
| 内容投影 | 平面视频 Flat、VR180 半等距柱状、VR360 等距柱状、等距鱼眼（默认 180°，可调 60–220° 镜头视场角） |
| 观看投影 | 直线透视（标准）、低畸变（柱面）、原始对照 |
| 双目布局 | Mono、SBS LR、SBS RL、TB、BT（`OU` 导入为 TB） |
| 显示眼别 | 左眼 / 右眼 |
| 显示区域 | 自适应舞台、16:9、21:9、4:3、1:1、9:16、铺满舞台（横屏） |
| 画质 | 自动（动态）、流畅 ≤720p、标准 ≤1080p、高清 ≤1440p、极致 ≤2160p |

“直线透视”与“低畸变（柱面）”是两种实际不同的视角反投影；“原始对照”按当前布局选眼后直接对照源画面并保留宽高比、不应用相机姿态。直线透视按 `tan(hFov/2)` 缩放；柱面模式水平/垂直都使用半视角的线性角度（`ndc.y * hFov/2 / aspect`），中心附近同角尺寸物体等宽等高。平面内容的虚拟平面固定以 90° 水平视角为参照，所以缩窄 FOV 会真正放大画面，而不是同时缩放射线和平面而互相抵消。改变显示区域只会改变实际 Canvas/视口宽高比，shader 始终按实际显示宽高比计算射线，因此不会把画面横向/纵向拉伸。

### 镜头与画面校准

- 鱼眼：镜头视场角、镜头圆心 X/Y、有效半径（× 半眼高）、居中圆形标定恢复按钮。
- 所有内容投影：画面偏移 X/Y（向右/向上为正）、画面旋转；另有手势灵敏度、视角锁定、VR180 边界限制。
- VR180 边界限制会钳制中心视场的主视锥，使中心区域留在 180° 半球内；主视锥之外的四角仍由 shader 裁为背景色，这是有意的边界行为。
- 这些参数和断点一起按文件保存；手动覆盖检测建议后，该文件下次加载会优先恢复用户配置。

## 调参、画质与性能

- 默认水平 FOV 90°（范围 40–130°），默认 yaw/pitch/roll 0°；直线透视垂直 FOV 为 `2 * atan(tan(hFov/2) / aspect)`，柱面模式为 `2 * atan((hFov/2) / aspect)`，VR180 边界限制也使用对应模式的垂直半视角。
- Canvas 输出预算与源视频纹理尺寸**相互独立**：`smooth` 最大 1× DPR/720p、`standard` 1.25×/1080p、`hd` 2×/1440p、`ultra` 3×/2160p，并同时受最大像素数限制。`auto` 从 `hd` 开始，按实际**视频新帧率**（不是包含视角重绘的总绘制次数；rAF 兼容路径用 `getVideoPlaybackQuality` 的总帧/丢帧增量封顶，拿不到可靠计数时标为估算且不据此升档）、解码丢帧与输出着色器 CPU 提交耗时按带滞回规则升降一档；解码或源上传成为瓶颈时不会盲目降低输出画质。
- `auto` 的期望帧率会按当前播放倍速换算（并封顶在 60 fps 基线），因此 0.5×/0.75× 慢放不会被误判成设备性能不足；切换倍速会重置统计窗口。
- 降低 Canvas 分辨率只减少输出像素，**不会缩小源纹理**，因此不能解决 8K 源帧上传超过 `MAX_TEXTURE_SIZE` 的问题。超过时应用会停下并明确说明是源纹理上限，而不是画质设置能修复的问题。
- 设置里打开“显示性能面板”后会显示：源尺寸、MP4 容器探测编码、容器帧率、`requestVideoFrameCallback` 实测帧率、渲染 FPS、视频新帧 FPS（rAF 兼容且无可靠帧计数时标“估算”）、视角重绘 FPS、`getVideoPlaybackQuality` 丢帧（不可用时显示不可用）、Canvas 尺寸/DPR、WebGL 版本与渲染器字符串、纹理上限、投影/布局/眼别/观看投影、水平/垂直 FOV 与姿态、画质、`texImage2D` 分配次数、`texSubImage2D` 上传帧数/字节数、上传与着色器 CPU 提交 EMA、纹理存活/创建/删除计数、帧回调模式与推断瓶颈。
- **时间含义**：上传/着色器时间只是 JavaScript 调用 WebGL API 的 CPU 提交时间，不是 GPU 执行耗时。本项目**未接入 GPU 计时**，所以面板把 GPU 耗时明确显示为“不可用（本项目未接入 GPU 计时）”；部分浏览器存在异步 GPU 计时扩展，但本项目没有采样它，也绝不把 CPU 提交时间当作 GPU 耗时。瓶颈提示是规则推断，不是性能结论；只有同设备同素材对比才可当作真实性能数据。

## 测试

```powershell
npm install
npm test
```

- 合成素材已随仓库提供（无版权依赖、非用户视频）：`tests/fixtures/` 下的 VR180 SBS 图案/视频、动态时间码、30 秒长片、平面 16:9、VR360 单目、VR360 高对比接缝、纯音频无视频轨样本、180° 鱼眼。图案使用经纬网格、带方向箭头、中心标记、两眼不同底色。
- 若要重新生成/新增素材：`npm run test:fixtures`；需要本机有 FFmpeg（`FFMPEG_PATH`，或 Python 的 `imageio-ffmpeg`）且支持 `libx264` 与 `aac`。已有素材存在时脚本会跳过编码；`node tests/generate-fixtures.mjs --force` 强制重建。图标可用 `python tests/generate-icons.py` 重新生成（Pillow + numpy，仅开发时使用）。
- 浏览器测试使用已安装的 Chrome/Edge，可通过 `CHROME_PATH` 指定；`playwright-core` 不下载浏览器。
- 测试分两层：Node 单测覆盖纯数学、布局、检测、自适应策略与本地身份；真实浏览器测试覆盖实际 H.264 解码帧与 shader 像素对照、拖动/滚轮/键盘/双指触摸、暂停 seek 后重绘、A–B/循环、全屏容器与 CSS 回退、上下文丢失恢复、隐藏页、rVFC/`rAF` 回退、换片 10 次、本地记录恢复/清空、IndexedDB 不可用，以及子路径 Service Worker 的升级、离线重开和隐私请求检查。
- 审查报告回归测试单独运行：`node --test VRFlow-review.test.mjs`（9 项：静音首播、等待手势/首帧、显存失败停止与错误卡、柱面 CPU/GLSL 比例、图标真实可见性、进度条焦点、平面缩放、重绘不升档）；第二轮 `node --test VRFlow-review-2.test.mjs`（5 项：加载时返回不覆盖记录、慢记录不跳过片头、首帧后持续 GL 错误停播、致命错误释放唤醒锁、rAF 兼容帧率不把重复上传算成新帧）。`tests/browser/review2.test.mjs` 另覆盖等待期换片/隐藏、迟到唤醒锁、续播/播完/短片起播、无帧计数时标注估算。
- 浏览器测试以 `?test=1` 启用只读/读回诊断钩子（`window.__vrflowTest`）；生产路径不使用它，测试中的少量 `gl.readPixels()`/2D Canvas 参考采样只用来比对，不在渲染循环中。详细命令、结果与未测项见 [PROGRESS.md](PROGRESS.md) 和 [TESTING.md](TESTING.md)。

## 部署到 GitHub Pages（需你手动确认后操作）

仓库已按 `/vr-player/` 子路径准备，但**不会自行启用 Pages 或改变可见性**。

1. 确认仓库方案和站点可见性（Pages 站点是否公开由你决定）。
2. 在 GitHub 仓库 Settings → Pages 选择从分支部署（例如 `main` 的根目录）。
3. 访问 `https://<你的账户>.github.io/vr-player/` 验证首次加载、离线重开和主屏幕安装。`.nojekyll` 已存在，JS/CSS/图标/Manifest/`start_url`/`scope`/Service Worker 全部是相对 `/vr-player/` 的路径。
4. 发布静态资源变更时，请同时提升 `sw.js` 里的 `CACHE_VERSION`（应用版本在 `js/config.js` 的 `APP_VERSION` 同步维护）。Service Worker 使用缓存优先的版本化 app shell，新 worker 安装/激活后会删除旧的 `vrflow-static-*` 缓存；已是新版本缓存的资源可离线打开。
5. 不要把任何用户视频、HEVC 样本、密钥或本地记录提交到仓库。

### 添加到主屏幕（iOS）

1. 用 Safari 打开 HTTPS 的 `/vr-player/`，等待首次加载完成（让 Service Worker 装好静态缓存）。
2. 分享 → “添加到主屏幕”；从主屏幕启动时 `display: standalone`，状态栏使用 `black-translucent`，页面按安全区排版。
3. 主屏幕模式下，若容器全屏不可用，会直接铺满可用视口并保留 Canvas/控制条。
4. 清除 Safari 网站数据会同时移除 IndexedDB 记录和离线缓存；再次打开需重新联网加载一次。

## 排错与兼容性

- **打不开/不出画面**：先更新到支持 WebGL2 的 Safari/Chrome；若提示“源视频超过纹理上限”，查看该设备 `MAX_TEXTURE_SIZE`，换较低分辨率源或设备。源尺寸限制不是用画质滑块能绕过的。
- **显存不足/纹理分配失败**：WebGL 报告 `OUT_OF_MEMORY` 时会暂停播放、停止帧调度并释放纹理，显示可操作的错误卡；换较低分辨率片源，或点“重试渲染”。降低 Canvas 画质不能缩小源纹理，因此不是解决源纹理显存不足的办法。
- **视频无法播放/解码**：iPhone 优先 H.264 或 HEVC 的 MP4；桌面 Chrome 通常不能解 HEVC，需换 H.264。MKV、MOV、WebM 等取决于浏览器/系统支持；错误卡片会给出对应提示。
- **自动播放被拒**：轻触中间“轻触播放”；在 iPhone 上播放最好由“打开视频”点选文件后直接在同一次手势里触发，若系统仍要求手势，会显示播放按钮。
- **声音**：网页无法控制系统音量，用实体音量键；静音按钮在底部控制条，设置里也说明。静音状态和倍速随记录保存。
- **全屏**：桌面 Chrome 能对播放舞台请求原生元素全屏；iPhone Safari 容器全屏不可用时自动改为 CSS 铺满并提示，不会退回原生双屏 `<video>`。
- **记录恢复**：刷新后浏览器不会保留已选文件的任意权限，需要点“重新选择文件并继续”重选同一文件；身份由文件名/大小/最后修改时间 + 相隔 16 KiB 的首/中/尾采样指纹生成（不全文哈希，同元数据不同内容会区分）。私有浏览或存储被禁时只影响记录，播放/投影仍可用，并在界面提示本地记录不可用。
- **离线**：仅缓存下面列出的静态应用资源；视频 Blob、HTTP Range、用户媒体/元数据一律不进入 Service Worker 或 IndexedDB。已安装缓存且未被清除时，可在离线状态打开首页并选择本地视频。
- **兼容性**：已验证 Windows 11、Chrome 159 headless（SwiftShader 软件 WebGL）、Node 24；Edge 159 另通过 3 项核心子集。Android Chrome/macOS Safari/iPhone Safari 与主屏幕模式未做真机结论；代码路径使用标准 Web APIs，并对 `rVFC` 降级、容器全屏回退、Safari/WebKit 前缀、`webkit-playsinline`、安全区和动态 `dvh` 做了处理。正式起播在异步查记录之后重新调用 `play()`，若 Safari 因此拦截，会按既有“轻触播放”入口提示。
- **无视频轨/上下文丢失**：纯音频或元数据不完整的文件会提示“没有可显示的视频画面”，不会误报为 GPU 纹理超限；切换文件恰好遇到 WebGL 上下文丢失时会等待恢复后自动继续，而不是显示 `MAX_TEXTURE_SIZE=0` 的错误。图形上下文恢复前会保留“图形上下文恢复中…”的等待态。
- **未纳入本轮**：AI 追踪、自动运镜、MP4 导出、NAS/云盘、字幕、HLS/DASH 分段加载均没有假按钮或依赖；立体声双画面同时渲染不在本平面播放器范围内（当前是左右目切换单画面）。

## 文件导航

- [index.html](index.html)、[css/style.css](css/style.css)：原创中文界面与响应式安全区布局
- [js/main.js](js/main.js)：协调播放、状态、控件、格式/错误/记录与测试钩子
- [js/player.js](js/player.js)：`HTMLVideoElement` 源生命周期与 rVFC/rAF 帧调度
- [js/renderer.js](js/renderer.js) + [js/shaders/](js/shaders/)：WebGL2 程序/全屏三角形/纹理与 GLSL
- [js/camera.js](js/camera.js)、[js/projection.js](js/projection.js)：坐标约定、旋转、投影/布局/鱼眼/校准数学
- [js/detector.js](js/detector.js)、[js/mp4probe.js](js/mp4probe.js)、[js/storage.js](js/storage.js)：格式建议、稀疏 MP4 探测、IndexedDB 记录
- [js/performance.js](js/performance.js)、[js/gestures.js](js/gestures.js)：画质预算/自适应与指针手势
- [manifest.webmanifest](manifest.webmanifest)、[sw.js](sw.js)、[.nojekyll](.nojekyll)、[assets/icons/](assets/icons/)：PWA 与图标
- [tests/](tests/)：CPU 单测、真实浏览器测试、合成素材/生成脚本、本地子路径测试服务器
- [ARCHITECTURE.md](ARCHITECTURE.md)、[PROGRESS.md](PROGRESS.md)、[TESTING.md](TESTING.md)、[prompts/02-review.md](prompts/02-review.md)：设计、进度、验收与复核

## 继续用 DSH 开发

在电脑上用 DSH 打开本项目目录，把下面这段发给它（保留原有启动指引）：

> 先读 AGENTS.md、prompts/01-build.md、PROGRESS.md 和 ARCHITECTURE.md，检查现有文件，然后直接编码。先跑通 VR180 左右双目到平面单画面的最小闭环并做测试，再依次完成其余阶段。每阶段更新进度和测试结果。遇到无法实测的 iPhone 行为如实标记。不要公开部署或上传用户视频。最后按 prompts/02-review.md 自查。
