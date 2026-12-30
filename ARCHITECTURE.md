# VRFlow 架构与实测约定

本文件记录已实现的实际结构、数学约定、生命周期、性能取舍和未验证项。功能范围以 [prompts/01-build.md](prompts/01-build.md) 为准，验收状态见 [PROGRESS.md](PROGRESS.md)。

## 运行边界与数据流

```text
用户选择 / 拖入本地 File
  → URL.createObjectURL(File)（唯一交给媒体的入口）
  → 隐藏的 HTMLVideoElement（playsinline / webkit-playsinline，保持 1px 透明不换源为全屏）
  → requestVideoFrameCallback（缺失时 rAF + currentTime 变化）
  → 仅在呈现新解码帧时 texSubImage2D 上传 GPU 纹理
  → WebGL2 全屏三角形 + 片元逆投影（读取相机/投影/布局 uniform）
  → Canvas（唯一可见播放画面，全屏时控制条与抽屉都在同一舞台内）
```

- 无构建步骤、无框架、无运行时第三方依赖、无后端/CDN/账户/统计。入口是 `index.html`，浏览器直接加载 `js/main.js` 及同目录模块。
- `index.html` 里的 `<video id="video" class="media-source">` 是解码/音频源，不展示；用户看到的播放、全屏、截图式参考只来自 WebGL Canvas。视频文件内容从不通过 `fetch`、XHR 或表单发送。
- `js/player.js` 的 `MediaPlayer` 管源生命周期（blob URL、load/pause/seek/rate/mute/loop、事件与 generation）；`FrameScheduler` 管帧到达与 rAF 调度；`js/renderer.js` 管 GL 程序、全屏三角形 VBO/VAO、纹理和 `readPixels` 测试读回。
- `js/main.js` 合并了播放器 UI 控制器（参考结构里的 `controls` 职责）和组合根，以避免多一层状态框架。`js/gestures.js` 单独处理 Pointer Events。
- PWA 的 Service Worker（`sw.js`）与 WebGL 渲染、IndexedDB 完全分离；缓存是 app shell 列表白名单，不接触视频或本地记录。

## 坐标、旋转与采样约定

### 射线与相机

- 世界坐标/相机基：**+X 向右，+Y 向上，前方是 -Z**。屏幕 NDC 的 +Y 向上，`vNdc` 是 `[-1,1]²` 的插值坐标。
- 渲染管线严格拆分为：`屏幕 NDC → 输出观看投影逆变换（inverseOutputProjection）→ 相机姿态旋转（rotateView）→ 输入镜头投影（projectToEye）→ 单眼校准 → 源视频采样`，输入镜头模型与输出观看投影完全独立。
- 标准直线透视（`rectilinear`，FOV 上限 130°）：`tanH = tan(hFov / 2)`，`tanV = tanH / aspect`，`dir = normalize(vec3(ndc.x * tanH, ndc.y * tanV, -1))`，`vFov = 2 * atan(tanH / aspect)`。
- 通用 Panini（`panini`，FOV 40–165°，参数 `paniniD ∈ [0, 2]` 默认 1.0、`paniniSqueeze ∈ [0, 1]` 默认 0.0）：标准 Sharpless/Postle 逆映射 `uEdge = (d+1)sin(h)/(d+cos(h))`，`k = (ndc.x * uEdge)/(d+1)`，`Δ = 1 + k²(1 - d²)`（`Δ < 0` 输出背景避免奇点/折叠），`cosLon = (-k²d + √Δ)/(k²+1)`，`sinLon = k(d + cosLon)`，`S = (d+1)/(d+cosLon)`，`vScale = S*(1-squeeze)+squeeze`，`dir = normalize(sinLon, (ndc.y*uEdge/aspect)/vScale, -cosLon)`。`d=0` 退化为精确直线透视；`d=1` 时水平轴全宽 1:1 共形（各向异性 1.000）且所有竖直线保持笔直；`vFov = 2 * atan(uEdge / aspect)`。
- 立体投影（`stereographic`，FOV 40–165°）：标准球面共形立体逆映射 `p = ndc.x * tan(h/2)`，`q = ndc.y * tan(h/2)/aspect`，`s² = p²+q²`，`dir = (2p, 2q, -(1-s²))/(1+s²)`，`vFov = 4 * atan(tan(h/2)/aspect)`。全画面（中心、边缘、四角）保持局部共形（各向异性 1.000），局部线性缩放按 `sec²(θ/2)` 温和外扩，明确区分局部形状保持与边缘面积放大。
- 低畸变“柱面”模式（`cylindrical`，FOV 40–165°）：`vec3(sin(ndc.x * hFov/2), ndc.y * (hFov/2) / aspect, -cos(ndc.x * hFov/2))` 再归一化，`vFov = 2 * atan((hFov/2)/aspect)`。
- 实验性混合投影评估结论：由于通用 Panini 已通过 `d∈[0,2]` 与 `paniniSqueeze∈[0,1]` 连续覆盖直线透视到广角压缩且 `d=1` 水平轴已达 1.000 共形，而立体投影已达全画面 1.000 共形，额外的径向分段混合反而引入过渡区各向异性拐点，未见实测优势，因此按要求不强行加入正式版本。
- 旋转矩阵（列向量，先 roll、再 pitch、再 yaw）是 **`R = Ry(-yaw) * Rx(pitch) * Rz(roll)`**。`+yaw` 看向右（+X），`+pitch` 看向上（+Y）。正 roll 下，局部 up 向 -X 方向倾斜，按 Rz 数学方向定义；UI 只写“画面旋转”。相机射线 = `R * localRay`。`fragment.glsl: rotateView` 与 `js/camera.js: rotateViewDirection` 用同一展开式，单元测试逐一验算。
- 相机姿态在状态里是目标值；手势/按键/滚轮更新目标，`js/main.js` 用约 45 ms 指数插值更新 `smooth`（约 `1 - exp(-dt/0.045)`），每帧只在需要时请求 rAF 重绘；暂停时也会平滑至目标并重绘。双击/复位按钮用立即值。

### 投影、布局与边界

- `VR180`：`lon = atan2(d.x, -d.z)`，`lat = atan2(d.y, hypot(d.x,d.z))`；有效判断 `|lon| <= π/2` 且 `|lat| <= π/2`（留浮点容差）。眼内 `u = 0.5 + lon/π`，`v = 0.5 - lat/π`。超出有效半球直接输出背景色，绝不回绕或采另一眼。
- `VR360`：`u = 0.5 + lon/(2π)` 后包绕到 `[0,1)`，`v = 0.5 - lat/π`；在眼矩形内处理 U 接缝，不跨眼。选中单眼的宽度为整数 texel 时（常见偶数宽 SBS/整宽 Mono），`sampleEyeTexture` 把接缝两侧的首/末列作为相邻 texel 做水平双线性混合（每 tap 落在 texel 中心，V 仍保持该眼内半 texel 的 clamp），不会在首尾列之间硬切；只有非整数单眼切分宽度等退化情况回退 clamp 采样。高对比接缝样本 `vr360-seam.mp4` 的像素回归为此提供证据。
- `Flat`：将世界射线与 `z = -1` 的虚拟平面求交，平面固定以 90° 水平视角为参照（`refTanH = 1`、`refTanV = 1/aspect`），再在给定显示宽高比内按该眼图像像素宽高比 contain 缩放；相机 FOV 只缩放射线，所以缩窄 FOV 会真正放大画面。不符合源开口方向的屏幕区域（上下或左右留黑）输出背景，因此不拉伸画面。CPU `projection.js` 与 GLSL `projectToEye` 同步。
- `Fisheye`（鱼眼输入镜头模型）：`θ = acos(clamp(-d.z,-1,1))`；支持 4 种光学模型（`uLensExtra.x`）：
  - `equidistant`（0，等距）：`r(θ) = θ / α`
  - `equisolid`（1，等立体角）：`r(θ) = sin(θ/2) / sin(α/2)`
  - `stereographic`（2，立体鱼眼）：`r(θ) = tan(θ/2) / tan(min(α, 0.95π)/2)`
  - `orthographic`（3，正交鱼眼，物理限制 `α ≤ π/2`）：`r(θ) = sin(θ) / sin(min(α, π/2))`
  - 新增有效裁剪范围 `lensCrop ∈ [0.2, 1.0]`（`uLensExtra.y`），`r(θ) > lensCrop` 直接裁为背景；支持左右眼独立校准槽 `eyeCalib`（切换左右眼自动保存/恢复每眼的镜头与偏移参数）及按需执行的低分辨率黑边圆域分析（`js/calibration.js`，最多采样 240px 宽帧，不进入渲染热路径，明确提示黑边不能单独证明光学模型）。
  - `eyeU = cx + 0.5 * lensRadius * radial * (d.x/sinθ) / eyeAspect`
  - `eyeV = cy - 0.5 * lensRadius * radial * (d.y/sinθ)`
  - `lensRadius` 以“半眼高”为单位（0.2–1.5），圆心 X/Y 为眼内归一化坐标。
- 图像校准（在眼内坐标上、布局映射前）：在眼像素宽高比空间绕眼中心旋转 `imageRotation`，再令 `u -= offsetX`、`v += offsetY`（显示上向右/向上为正）。VR360 随后包绕 U；其余投影检查 `[0,1]²`；不合法即背景。镜头圆心、半径与这些校准值分开。
- 布局（`getEyeRect` 与 GLSL `eyeRect` 相同）以源 UV 左上为原点：
  - Mono：全图；SBS LR：左眼左半、右眼右半；SBS RL：左眼右半、右眼左半；
  - TB：左眼上半、右眼下半；BT：左眼下半、右眼上半。
- 源采样边界：眼内 UV 映射到整图矩形后，clamp 到该矩形四边内缩 **半个源 texel**（`0.5 / sourceWidth`、`0.5 / sourceHeight`）。这样 `GL_LINEAR` 的双线性足迹不会跨入另一眼或纹理外；单眼偶数列/奇数列边界都适用。
- 原始对照（`viewMode = raw`）：忽略相机/内容投影/校准，直接按当前布局眼矩形把其图像 aspect contain 到屏幕，超界为背景；它与标准直线透视、低畸变模式在测试中给出不同像素。
- 纹理纵轴：没有设置 `UNPACK_FLIP_Y_WEBGL=true`（明确 `false`），源图以**左上原点、V 向下**直接映射；整条管线只经这套坐标，不存在第二次翻转。浏览器测试用带方向箭头的非对称图案确认“上/下/镜像”没有颠倒。

### 视场与 VR180 边界

- 默认 `hfov=90°`（40–130），yaw/pitch/roll 默认 0；直线透视竖直 FOV 由 `2 * atan(tan(hFov/2) / aspect)` 推导（16:9 时约 58.72°），柱面模式为 `2 * atan((hFov/2) / aspect)`；垂直 FOV 显示与 VR180 边界限制按当前 `viewMode` 选择公式。
- `vr180Limit` 开启且投影为 `vr180` 时，`applyVr180Limit` 将 yaw/pitch 钳制到让中心主视锥留在半球内的范围：
  - `maxYaw = max(0, π/2 - hFov/2)`；直线透视 `maxPitch = max(0, π/2 - atan(tan(hFov/2)/aspect))`，柱面模式 `maxPitch = max(0, π/2 - atan((hFov/2)/aspect))`；roll 不参与钳制。
  - 四角可能仍超出由半球决定的可见域，此时片段着色器输出背景；这是明确边界而非缺失采样。UI 文案说明“限制中心视线，避开半球外黑边”。
- 视角锁定（`viewLocked`）在 `GestureController`（拖动 >5px、捏合、滚轮、双击触发锁定提示，单次轻触仅呼出控制条）与键盘处理中禁用视角操作；设置滑块/复位按钮仍可有意改变视角，属于显式操作。`GestureController` 在 `window.blur`、`document.hidden` 与 `lostpointercapture` 时调用 `reset()` 清空指针状态，防止中断手势后单指拖动误入捏合缩放。防误触锁（`touchLocked`）还会禁用画面指针事件、键盘和所有 chrome，只保留顶部“解锁”。

## 渲染器与媒体生命周期

### 纹理和 GL 资源

- 初始化：`canvas.getContext('webgl2', {alpha:false, antialias:false, depth:false, stencil:false, preserveDrawingBuffer:false, powerPreference:'high-performance'})`。创建并缓存一个 GLSL ES 3.00 程序、一个 VAO、一个 3 顶点 VBO（`[-1,-1],[3,-1],[-1,3]` 的全屏三角形）；shader 源从同部署路径 `js/shaders/*.glsl` fetch，只缓存静态资源由 SW 负责。
- 每次源首次上传/尺寸变化：创建（或复用／在切换源时先删除）一张 `RGBA8` 纹理，`LINEAR`/`LINEAR`、`CLAMP_TO_EDGE`，用 `texImage2D(..., null)` **只分配一次**；每一新帧只调用 9 参数 `texSubImage2D(..., video)`，不做 mipmap。`UNPACK_FLIP_Y_WEBGL=false`。`gl.getError()` 在分配与首次上传时校验，之后**每 500 ms 最多一次**低频采样（不是每帧同步查询）；`firstUploadChecked` 只在首次上传校验确实为 `NO_ERROR` 后才置真，失败后的下一帧仍会校验。首帧成功后的持续 `INVALID_VALUE` 等错误也会在测试的 2.5 s 窗口内被识别为渲染失败并停播；`CONTEXT_LOST_WEBGL` 只走上下文丢失提示，不误报渲染错误卡。
- 输入没有视频轨（`videoWidth/videoHeight` 为 0，例如纯音频 MP4）时在尝试纹理分配前给出“没有可显示的视频画面”，不会误报 `0×0` 超过纹理上限；上下文暂失期间 `sourceFits` 返回 false 仅作为“尚不可用”，`main.js` 不拿它当 `MAX_TEXTURE_SIZE` 超限，换片时遇到上下文丢失会显示等待态并在恢复后继续。
- 切换源（`openSelectedFile`）先 `scheduler.stop()` 取消旧 rVFC/rAF，旧 `MediaPlayer.open` 回收掉旧 `URL.revokeObjectURL`，`renderer.releaseSource()` 删除旧纹理；页面返回首页/关闭媒体也释放 URL、纹理和调度器。程序/VBO/VAO 跨源复用。只在测试钩子中按需 `gl.readPixels`；正常路径不 `getImageData`、不 CPU 逐像素、不同步读回。
- 逐帧热路径：`FrameScheduler` 回调只保留常量 info 对象；`Renderer.uploadVideo` 复用同一个结果对象，避免每帧分配临时结果对象/数组。
- 上下文丢失：`webglcontextlost` 阻止默认行为，停调度/停统计并显示“图形上下文恢复中…”，`Renderer` 清空失效 GL 引用；`webglcontextrestored` 重建程序/VAO/VBO、重新设源尺寸、重新上传当前帧、恢复调度。`WEBGL_lose_context` 的自动化用例验证了恢复后 `liveTextures=1` 且像素一致。
- 出错路径：WebGL2 不可用/着色器/程序失败显示不可恢复错误卡；源宽或高超过 `MAX_TEXTURE_SIZE` 在**第一次上传前**就停下并解释源纹理限制、明确 Canvas 降分辨率无效；<video> 错误映射 `MediaError` 1–4 为中文可操作提示；`play()` `NotAllowedError` 显示轻触播放，不当作致命错误。`texImage2D`/`texSubImage2D` 的 WebGL `OUT_OF_MEMORY` 及首帧后低频采样发现的其他上传/渲染错误统一走 `handleUploadFailure`（首次捕获与 rVFC/rAF 连续帧同一路径）：暂停媒体、停止调度、释放纹理、显示“显存不足”或“视频画面渲染失败”错误卡与“重试渲染”按钮（重试会重新打开当前文件），不会在视频继续播放时无限重试。`failPlayback` 在 `errorActive` 过滤 pause 事件之前直接 `releaseWakeLock()`；唤醒锁按 generation 跟踪 pending 请求（`wakeLockPending` 集合），异步 `request()` 完成时再次检查 `playerActive`、当前 generation、`document.hidden`、`media.playing` 和 `errorActive`，迟到或不再需要的锁立即 `release()`；旧 generation 的请求成功后重新检查当前片源并在需要时补申请，权限拒绝不自动重试/轮询。普通首次上传失败也停播并给出重试入口，而 `no-frame` 仍是可恢复的首帧未就绪等待。

### 帧调度与状态

- 有 `requestVideoFrameCallback`：播放时 `start` 订一次回调，每次呈现回调 → `handleVideoFrame` → 上传并绘制 → 预订下一次（同一时刻至多一个待处理回调）。暂停时取消 rVFC 待处理、对暂停/seeked 用一次 rAF capture 强制上传当前帧。
- 无 rVFC：播放中 rAF 循环，只有 `video.currentTime` 与上次不同才调用上传；暂停时停止循环，seeked/暂停用显式 capture。`currentTime` 在相邻呈现画面间也会前进，所以这只是“可能新帧”的启发式：若 `getVideoPlaybackQuality()` 可用且总帧/丢帧计数会随播放推进，`sampleStats` 用 `max(0, totalVideoFrames 增量 − droppedVideoFrames 增量)` 给 `videoFps` 设上限（+1 fps 边界容差），`uploadsPerSecond` 仍保留原始上传次数；API 缺失、计数 1 s 内不推进、计数回退或总帧计数在播放中停滞时把 `stats.videoFpsEstimated=true`（报告估算但跳过 governor 调档），调试面板显示“rAF 估算，帧计数不可用”。rVFC 路径按成功上传并绘制的 `FRAME_INFO` 回调计数（`videoFrameDeliveries`，不含暂停抓帧/相机重绘/界面重绘），不使用可能停滞的辅助 `getVideoPlaybackQuality` 计数压低它；`uploadsPerSecond` 仍是原始上传率。
- 相机/设置变化不修改视频纹理：只 `scheduler.requestRender()` 进行 rAF 重绘；暂停 seek/暂停后立即捕获当前帧并重绘。`media` 的 `seeking` 清空源帧 EMA，`seeked` 清 `abSeeking`、更新 UI，并在暂停时立即 capture。
- 播放事件驱动 UI；`timeupdate` 约每秒 4 次更新进度和节流保存；暂停/隐藏/pagehide/切换保存位置。`ended` 按 AB 循环 > 单曲循环（原生 loop + 回退处理）> 显示重播提示；当 AB 循环激活时，应用关闭原生 `video.loop`（`effectiveNativeLoop()`）避免片尾原生回绕到 0 抢占 `abA`；从 `ended` 经 `-10s` 或进度条回退时，`seeking`/`seeked` 在非自动播放被拒且 `!video.ended` 下立即清除 `needsPlayGesture` 并隐藏重播遮罩；`togglePlayback` 在 AB 的 A–B 边界触发 seek 后仍会真正 `play()`（回归测试覆盖）。`#seekBar` 在 `loading`、`errorActive` 或 `recordIssue` 期间保持禁用，切后台/换片/回首页统一清理 `seekDragging`/`dragTarget`；“人物观影”预设在手动修改观看模式/FOV/比例、`resetView()`、换片或回首页时同步清除撤销态。
- 手势与首帧等待解耦：`needsPlayGesture` 独立于 `loading`；`playrejected` 后即使只有元数据、`loading` 仍为真，`#playPrompt` 也保持可见，中央入口与 `togglePlayback` 都允许在加载期直接再调用一次 `play()`；成功后继续等待 first frame/`loadeddata`，不在“等待用户手势”和“等待首帧”之间互相阻塞。位置确认后，即使 `readyState` 只有元数据也允许静音 `play()` 请求解码；首帧以成功上传并绘制（`FRAME_INFO` 或 `CAPTURE_INFO`）为准，此前的 `formalStartPending` 阶段始终强制静音，`maybeFinishFormalStart()` 才应用 `state.muted` 并在需要时 `play()`。等待超过 `FIRST_FRAME_STALL_MS` 会设置 `firstFrameStalled` 并显示“重试取帧”入口；`retryFirstFrame()` 会重新请求（必要时先 pause/capture）；隐藏期间计时器不会设置 `firstFrameStalled`，返回前台若仍 `formalStartPending`、未显示重试提示且非用户主动暂停，会重新安排同一 1.8 s 检查。等待期间暂停/恢复点击、切片、返回首页都由 generation、`playerActive` 和计时器清理收尾。图标切换对 SVG 使用 `toggleAttribute('hidden', …)`（SVG 没有 HTML 反射的 `hidden` 属性）；进度条仅在 pointerdown 后暂停跟随，pointerup/pointercancel/change 恢复，焦点本身不冻结滑块。
- 隐藏页（`visibilitychange`）保存进度并停 rVFC/rAF/统计/auto-hide；重新可见时重启、强制 capture 当前帧；模拟 hidden 用例确认隐藏期间不继续出帧。切回后若 rVFC 不可用仍走 rAF 路径。
- `js/player.js` 的等待 helper 在 generation 变化（新的 sourcechange/close）时以 `AbortError` 结束旧等待，配合 `main.js` 的 generation 检查避免快速换片后的旧回调改状态；换片十次用例检查 blob 创建/释放和存活纹理。

### 保存与身份（不存视频）

- `js/storage.js` 的本地 ID：`encodeURIComponent(file.name)|size|lastModified|指纹`。指纹只对文件首/中/尾最多三片各 16 KiB（共 ≤48 KiB）做 SHA-256 截断 32 hex；非安全上下文 `crypto.subtle` 不可用时降级为同采样上的 FNV-1a。它不是全长内容哈希，不读取整片；同名称/大小/最后修改但采样内容不同会得到不同 key（冲突处理），同内容同元数据稳定；修改 mtime 会生成新 key（按设计使用最后修改时间）。极端情况下只在未采样的中间区间不同且其他元数据完全相同的文件仍可能撞同一记录，这是采样指纹的已知边界。
- IndexedDB `vrflow` v1，object store `records`（keyPath `id`，索引 `updatedAt`、`baseId`）。记录只含 `id/baseId/fingerprint/name/size/lastModified/position/duration/config/manual/updatedAt/version`；`config` 通过 `sanitizeConfig` 做白名单、范围钳制、角度归一化和无效 AB 禁用；绝不包含 Blob、URL、文件字节或视频数据。
- 选择文件后先用 `MediaPlayer.open` 建 blob URL，**先静音再 `play()`**（在同一次用户手势任务进入），然后并行取采样身份、等 metadata、检测并读记录。这个静音预播只是保留开片手势的自动播放许可：最长 350 ms，读到记录/准备正式起播前一定 `pause()`；正式起播位置明确为**校验后的历史位置或 0**（原记录位置 >0.25 s 且限在片尾前 0.5 s，否则为 0），`positionAtStart` 区分 `ok` / `seek-rejected` / `mismatch` / `timeout` / `superseded`，并在返回 `ok` 前核验 `seeking` 与实际 `currentTime`（容差 0.25 s，2 s 超时也算失败，不会静默按起点保存）。位置确认后先应用倍速/循环并设置 `saveReady`/`formalStartPending`，视频保持强制静音；即使只有元数据也会发出静音 `play()` 请求解码，首帧模板/纹理就绪并成功上传绘制后才 `setMuted(state.muted)` 并（若尚未播放）正式 `play()`。有记录优先恢复 config，无记录用自动建议的 projection/layout/eye；手动点“轻触播放”仍可在点击里重试。快速换片/返回首页由 generation 与 `playerActive` 检查丢弃旧恢复任务。新文件不会沿用上一个文件的记录；手动覆盖后再保存会标记 `manual=true`，下次恢复优先于自动建议。`makeRecord` 在片尾附近把位置归零以便重新开始。
- **保存资格**由每次打开的 `saveReady` + `saveReadyGeneration` 控制：只有 generation 仍是当前、记录已读到并校验、起播位置已确认、且 `playerActive` 时才允许 `scheduleSave`/`saveRecordNow`（定时、pause、goHome、切文件、visibilitychange、pagehide、ended 等统一入口）。加载等待中换文件、返回首页、隐藏页面直接舍弃本次临时状态，不覆盖旧记录；`saveRecordNow` 在 IndexedDB 写完后再次比较 generation，旧快照可以保存原来的文件但不会把新文件标成 `currentRecord`。读记录抛错与“确实没有记录”（`getRecord` 返回 null）分离：失败时 `showRecordIssue` 保持静音、`saveReady=false`，弹出 `recordIssueDialog` 的“重试读取/静音从头播放/返回首页（保留原记录）”；`positionAtStart` 失败或超时同样保留原记录并弹出“重试定位/从头播放/返回首页”，只有重试成功或用户明确选择从头播放后才恢复/确认起点并允许保存。重试定位沿用本次失败的 `startAt` 与 `explicitRestart`：若选“从头播放”后 0 秒定位再失败，再点重试仍定位 0，不会回到旧进度；普通续播失败后的重试仍回原位置。记录恢复弹窗单独允许纵向滚动并让长错误文本任意换行，667×270 等短横屏可滚到“返回首页（保留原记录）”并点按；成功恢复后继续调整视角/进度再退出仍会保存新值。
- 首页只显示最近的记录（“上次播放”），刷新后不假设文件权限，由“重新选择文件并继续”让用户重选同一文件。`clearAll` 只删 records store；清除时置 `autosaveSuppressed`，避免当前播放马上又写回。`LocalStore.getRecord` 只在没有记录时返回 null，IndexedDB 读取失败会抛出（`lastError` 同时记录）供调用器区分并保护旧记录；`listRecords/latestRecord` 仍对首页容错。`getRecord` 遇到已关闭连接（`InvalidStateError`）时只清掉发生错误的那个缓存连接（仅当 `this.db` 仍是它），下一次用户重试由 `open()` 新建连接并读回原记录；其他正常连接不受影响，读失败仍抛出而不是当作没有记录。完全禁用 IndexedDB 时 `loadInitialState` 把 `storeAvailable=false` 并按既有无存储路径播放/投影，设置调整仍会触发“本地记录不可用”提示；测试用 `indexedDB=undefined` 验证。

## Canvas 预算、性能证据与自适应

- `js/performance.js` `computeOutputSize` 用 CSS 视口尺寸、`devicePixelRatio`、模式和 autoStep 求 Canvas backing 尺寸：先限 DPR 上限，再同时限最大高与最大像素数，保持同比例缩小。`fitAspect` 用于固定比例视口，`fill` 用整个舞台（忽略安全区留白），`adaptive` 用安全区。`layoutCanvas` 以测得的 safe-box offset/size 中心设置视口 `left/top`（非对称上下安全区也不会漂移）；`fill` 以舞台中心。实际输出宽高比始终传给 shader 的 `uAspect`。
- 预算表：

| 模式 | 最大 DPR | 最大高 | 最大像素 |
| --- | ---: | ---: | ---: |
| 流畅 `smooth` | 1 | 720 | 1280×720 |
| 标准 `standard` | 1.25 | 1080 | 1920×1080 |
| 高清 `hd` | 2 | 1440 | 2560×1440 |
| 极致 `ultra` | 3 | 2160 | 3840×2160 |

- `stats.fps` 是 `framesRendered` 的绘制率（含相机/UI 重绘）；`stats.uploadsPerSecond` 是原始上传率（含暂停抓帧），`stats.videoFps` 是新帧率：rVFC 路径按成功上传并绘制的 `FRAME_INFO` 计数（排除暂停抓帧/相机重绘），rAF 兼容路径以 `max(0, totalVideoFrames 增量 − droppedVideoFrames 增量)` 封顶；计数回退、停滞或 API 不可用时为估算并带 `videoFpsEstimated`，此时跳过 governor 调档。`stats.redrawFps` 是两者之差（纯视角重绘）。`auto` 从 2（hd）开始，`AutoQualityGovernor` 只把**视频新帧率** `videoFps/expectedFps` 当作流畅度：连续 2 个窗口 `< 0.78` 或输出着色器 CPU 提交 EMA `>14 ms` 才降一档；连续 5 个窗口 `>= 0.94`、输出提交 `<9 ms` 且本窗口无解码丢帧才升一档；每次变动后 4 个窗口冷却，中性窗口清空好坏 streak。解码丢帧 `>1` 或上传 EMA `>8 ms` 且输出提交未超阈值时该窗口视为中性，不因解码/源上传瓶颈盲目降低 Canvas 输出画质（上传耗时也不计入降档 CPU 阈值）。`expectedFps = expectedRenderFps(容器fps 优先，否则 rVFC mediaTime EMA, video.playbackRate, 60)`：按实际倍速换算并在 60Hz 基线封顶，避免 0.5×/0.75× 慢放或 60Hz 屏上的 2× 被当成性能不足。播放恢复和切换倍速时重置统计窗口，避免暂停时长/旧倍速污染升/降档。启动/切回可见时重置样本。窗口为 1 秒，统计用 `setInterval` 只更新 debug，不参与逐帧路径。
- 瓶颈推断字段逐项显示：源纹理是否超上限（硬判断）、`getVideoPlaybackQuality().droppedVideoFrames` 增量（可测）、上传/着色器 CPU EMA 阈值（仅 CPU 提交）、低帧率伴随高输出像素时提示可能为填充/GPU（推断）。GPU 时长显示“不可用（本项目未接入 GPU 计时）”：本项目未采样 GPU 计时（部分浏览器有异步扩展，但未接入），也没有拿 `texSubImage2D` CPU 时间冒充 GPU 上传耗时。
- 本次实测（Windows 11，Chrome 159 无头，软件 SwiftShader，1280×720 Canvas，`vr180-sbs.mp4` 1024×512 30fps H.264）：容器探测 `H.264 / AVC`、30 fps；`texImage2D` 1 次、`texSubImage2D` 每新帧一次；`uploadMsEma` 约 0.2–3.4 ms，着色器 CPU 提交 <0.2 ms（随 headless CPU 波动）；软件光栅下实际渲染帧率约 15 fps 且触发自动降档，不能代表 iPhone GPU，不能当作 8K 或真机性能结论。真机性能测量方案见 TESTING.md。

## 格式识别

- `js/detector.js` 结合文件名规范化 token/正则、MP4 内嵌空间元数据（`spatial`）与 `videoWidth/videoHeight` 比例给出建议。支持 `VR180/VR360/SBS/LR/RL/TB/OU/BT/Mono/FISHEYE/180/360/MKX`（MKX 作为鱼眼镜头线索）、单眼线索（`lefteyeonly`/`righteyeonly`/`单眼` → `mono`）、8K（只记作分辨率线索，不单独决定投影），中文“左右/右左/上下/下上/单目/单眼/鱼眼”，以及 `SIDE BY SIDE`、`OVER UNDER`。
- 2:1 无关键字且无内嵌空间元数据时：建议 VR180 SBS LR，置信度 `uncertain`，明确提示“可能是 VR180 SBS，也可能是 VR360 单目”，列出备选；1:1 / 4:1 / 1:2 等弱线索分别给建议与替代，1:1 不武断。名称 token 冲突（例如 SBS 与 TB、VR180 与 VR360）标记 conflict，返回可手动修改的保守建议。`SBS + RL` 解析为 RL 而不是误判冲突（只有 SBS 中性时视为 LR）。文件名或内嵌空间元数据提供明确投影与布局时为 `strong`（含 `st3d`/`sv3d` 的非 2:1 变形编码如 1920×1440 SBS 仍可信）；单边线索/不确定为 `likely/uncertain`；仅文件名与比例不一致会降为 `uncertain`。
- `js/mp4probe.js` 稀疏读取顶层 box 头，`mdat` 直接跳过，仅把 `moov`（≤64 MiB 上限）读入内存，解析首个视频轨编码、fps、`st3d`（0=mono、1=TB、2=SBS-LR；mode 3 标为 `customStereo` 不强判左右切眼）、`sv3d`（`equi` 边界区分 VR180/VR360、`mshp`/`ytmp` 标为未实现网格并降级不确定）及 `GSpherical` UUID XMP（严格校验 `CroppedAreaImageWidthPixels` 存在且 `0 < croppedW ≤ fullW` 才判定半球）。每次开片只创建一个探测任务：400 ms 内返回则直接参与首帧格式判断；超时后先正常播放，待同一代次结果返回后仅刷新建议/置信度与一键应用提示，不强行中断播放。
- 记录格式来源显式保存在 `record.formatSource`（`'auto'|'manual'`，兼容旧版 `manual` 布尔位）：旧记录若为 `auto` 且新版有高可信建议（如内嵌元数据），开片自动升级投影/布局/眼别，同时保留进度、静音与视角；若为 `manual` 则严格保留用户配置；保存时按显式操作记录 `formatManual`，不再凭“当前值不等于建议”反推手动状态。
- 取景策略、一键预设与进度条预览：新增完整场景/智能适配/沉浸全屏取景模式、`computeViewportCoverage` 单眼视区小地图与实时 H/V FOV 读数、5 套一键观影预设（支持撤销与 `localStorage` 本地新片全局默认）；进度条拖动新增时间浮窗与 ≤4K 按需单解码器 250ms 合并缩略图（>10 MP 如 6K/8K 或低内存自动降级纯时间预览）、松手优先主视频定位及 260ms 定位提示 / 4.5s 超时自动恢复。

## PWA 与静态部署

- `manifest.webmanifest`：`name/short_name`、`start_url: "./"`、`scope: "./"`、`display: "standalone"`、`orientation: "any"`、主题/背景色、192/512 any 图标和 512 maskable 图标都相对 `/vr-player/`。`index.html` 链接相对 manifest、apple-touch-icon；`apple-mobile-web-app-*`、`theme-color`、`viewport-fit=cover` 配齐；`.nojekyll` 存在。
- `sw.js` 是 classic Service Worker（不是 module）。`CACHE_VERSION=1.1.0`（与 `js/config.js` 的 `APP_VERSION` 一致），缓存名 `vrflow-static-1.1.0`，`ASSET_PATHS` 显式列全静态 app shell（HTML/CSS/全部 JS 含 `js/calibration.js`/GLSL/manifest/图标；不含测试文件、`.md`、`.nojekyll`、任何媒体）。install 使用带 `cache:'reload'` 的请求 `cache.addAll` 后 `skipWaiting`；activate 删除其他 `vrflow-static-*` 旧缓存后 `clients.claim`。
- fetch 仅处理同源、`GET`、在本 scope 内、无 `Range` 的请求：navigate 返回缓存的 `index.html`（离线回退）；其余仅当 pathname 在 `ASSET_PATHS` 中才缓存优先回源。未列出的媒体等请求直接放行、不拦截不缓存。浏览器测试在 `/vr-player/` 子路径下验证了 SW scope/缓存（从 sw.js 读取当前版本并模拟下一版本）的旧缓存清理、离线 reload、离线选择视频并真实出像素、全程仅同源静态请求与 `blob:` 本地媒体，不含外站请求或 POST。
- GitHub Pages 的部署用户需手动确认可见性/启用；本仓库没有自动开启 Pages，也未更改仓库设置。

## 测试结构与证据

- CPU 单测（`tests/unit/*.test.mjs`，Node `node:test`）：相机方向/旋转顺序/FOV/边界、VR180/VR360/Flat/Fisheye/布局/半 texel/校准 math、格式探测表、画质预算/自适应滞回、身份指纹（只读采样范围 ≤48 KiB）、config/record 白名单与不含媒体字段。
- 浏览器测试（`tests/browser/*.test.mjs`，`playwright-core` 控制系统 Chrome/Edge，不下载浏览器）：用 FFmpeg 生成的合成 H.264/AAC 真实 MP4 作为文件选择输入，暂停在指定时间后用 2D Canvas 对同一 `<video>` 解码帧做和 GL 纹理相同的中心/双线性参考，与真实 WebGL `readPixels` 结果比较（参考 NDC 取实际被读像素的像素中心，不是数学采样点；VR360 参考镜像首尾列混合；测试钩子 `sample` 会 snap 平滑相机、重新渲染；正常生产路径没有读回）；另有时间码视频验证暂停 seek 后确用新帧重绘。用例还验证换片 10 次 URL/纹理释放、上下文丢失恢复/丢失期间换片、纯音频 0×0 错误分支、hidden 生命周期、无 rVFC 降级、真实双指 CDP 触摸缩放/拖动、竖屏/横屏与不对称安全区抽屉/比例/居中、原生全屏与 CSS 全屏回退、调试面板指标、IndexedDB 失败、PWA 升级/离线。`tests/browser/review3.test.mjs` 追加第三轮边界：慢首帧/元数据取帧与停滞重试、等待期切片/退出/重复点击、记录读取失败与静音从头、定位拒绝/超时/从头选择、旧片唤醒锁与权限拒绝、rVFC 停滞辅助计数、rAF 丢帧/零丢帧/计数重置。`tests/browser/review4.test.mjs` 追加第四轮边界：关闭缓存 IndexedDB 连接后重试重开、从头定位再次失败后重试仍定位 0、首帧等待期后台返回重新计时、用户暂停不重排检查、667×270 短横屏记录弹窗可滚动并保留记录退出。测试服务器 `tests/serve.mjs` 把仓库挂到 `/vr-player/`，属于开发/测试工具，不是播放器运行依赖。
- 合成素材位于 `tests/fixtures/`；由 `tests/generate-fixtures.mjs` 用原创新图案和 FFmpeg（libx264/AAC）生成，不含用户媒体或受版权依赖。`generate-icons.py` 生成原创图标 PNG。
- 真机自动化和性能结论未包含在上述结果里：详见 PROGRESS.md 的“未验证项”。

## 仍待真机验证与已知限制

1. iPhone 15 Pro 及以上 Safari、主屏幕独立模式下的真实播放、音频同步、锁屏/来电打断、前后台恢复、原生/回退全屏与底部安全区；本机只做无头 Chromium 的模拟，不能算 iPhone 实测。
2. 8K（7680×3840）/ 5.76K / 4K 的 HEVC/H.264 解码、源纹理 `MAX_TEXTURE_SIZE` 实机值、上传与 GPU 真实耗时、掉帧和发热；仅做了 1024×512 H.264 的自动化像素/生命周期与软件光栅下的 CPU 计时。8K 是否能流畅由设备和编码决定，不作保证。
3. Safari 的 `requestVideoFrameCallback`/`getVideoPlaybackQuality` 差异、iOS 动态地址栏/安全区实际 env 值、主屏幕下全屏策略和容器全屏能力未逐一实测；代码已有降级路径。
4. MP4 内嵌空间元数据已支持常见 `st3d`、`sv3d`（`equi`/`ytmp`/`mshp`）与 `GSpherical` UUID XMP；未覆盖 WebM/MKV 容器空间元数据及非标准专有标记，对无元数据且无关键词的 2:1 影片仍需用户确认“不确定”提示并手动覆盖。
5. 大文件仅用 Blob URL 交给浏览器；不实现 MSE/HLS/DASH 分片网络加载、转码或导出；长片极端 seek/内存行为取决于 Safari 媒体实现。IndexedDB 样本指纹不覆盖全部字节（设计如此）。
6. 低畸变模式是经测试的柱面低畸变替代，不冒充几何精确的 Panini；原始对照按单眼 contain，不会同时并排显示两眼。应用为平面单画面播放器，不做头显双目渲染、WebXR 或眼动追踪。

## 本地进度条定位（合入 1.1.0）

仅在完成拖动时调用 `seekFromSlider`。`auto` 在源最长边达到 3840 且可信同步样本表可用时，二分查找最近的关键帧，偏差不超过 0.5 秒。`fast` 将范围放宽到 1 秒，索引缺失时允许浏览器原生 `fastSeek`，此时浏览器决定误差。精确模式、两端、短于 1 秒的操作、A/B 循环、续播、键盘和前后跳转仍走 `currentTime`。`seekMode` 按文件保存，缺失时为 `auto`。

在原有单次 MP4 探测中读取 `stss`、`stts`、`ctts` 与简单 `elst`。按时间表游标计算 `(DTS + CTTS − media_time) / timescale`，不构造逐帧数组。限制同步点 10 万个、每种时间表 50 万行。无表、复杂编辑、无效时间或次序错误时放弃索引。探测超过启动等待期限仍复用同一任务，不扫描视频数据来建立关键帧表。

拖动预览统一在单个 `#seekPreview` 气泡展示：优先命中当前影片已绘制单眼画面的轻量缓存（`scrubFrames`，至少间隔 3 秒，最多保留 32 张 160×90 画布，原始 RGBA 像素约 1.76 MiB，只展示相距不到 1.6 秒的样本；输出超过 250 万像素或上传耗时均值超过 30 ms 时跳过采样，采样调用超过 16 ms 或异常则本片停止新增，换片/退出/出错时清空且不持久化）；未命中时对 4K 以下影片走 250ms 合并的按需缩略图，6K/8K 或高负载降级为仅时间预览；松手后立刻提示“正在定位画面…”，并保留超时自动重试恢复。

## iPhone 原生实验版（独立分支 ios-native）

- 工程和安装流程见 [ios/README.md](ios/README.md)。与网页入口、Service Worker、Pages 部署完全隔离。只从系统文件选择器取得 URL，关闭时移除播放项并结束安全作用域。
- AVPlayer 管理音轨和时钟。AVPlayerItemVideoOutput 请求 8 位视频范围 NV12。MovieView 按主机时间取得新帧，用 CVMetalTextureCache 分别映射 Y、CbCr 平面。每次 GPU 提交持有两张纹理及源帧直到完成，最多两个命令缓冲在途。暂停时复用最后一帧响应环视。播放器仍须解码整张图，不能据此推断硬件解码、绝对零拷贝或实际内存节省。
- Video.metal 按输出分辨率反向采样。Projection.h 是 Metal 和 C++ 测试共用的数学实现。相机 +Z 向前、+Y 向上，图像原点左上。按长边设视野，边缘压缩从 0 至 1，输入支持半等距柱状图与中心等距鱼眼。SBS 边界按色度纹素中心向内钳制。颜色矩阵支持 601、709、2020 系数，未实现 HDR 管线。
- 拖动暂停实际播放，保留播放意图。SeekQueue 只存最后一个预览位置，每次预览间隔至少 180 ms，前一次返回前不再发预览。松手切换代次，取消旧请求，以前后 120 ms 容差定位，成功后按播放意图恢复。关闭、换片及新操作均使旧回调失效。统计以帧提交为准。

### 模拟器回归边界

`ios/Simulator/` 和 `.github/workflows/ios-simulator.yml` 在临时副本中创建 XCUITest 目标，用参数打开生成的双目视频。系统文件选择器单独测试。播放状态、手势和投影通过可访问性控件及实际屏幕截图验证。测试代码和样片不进入真机包。详见 [测试设计与实测记录](ios/SIMULATOR.md)。

### 人物投影对照

`tests/portraits` 为独立的 GitHub Actions 任务。Linux 构建机校验五份有许可的视频（见 tests/portraits/credits.txt），前两份截取 7 秒，新增三份各取 4 秒，静音转成单目 H.264。macOS 在临时的模拟器工程里暂停视频，保持同一帧，改变相机参数，原生着色器和播放实现不变。只在测试代码或工作流变更时运行。正式版不含测试素材、自动开片或机位切换入口。

测试结果中的局部横纵比描述同一个画面区域的横向缩放与纵向缩放之比。测量脚本从各场景的中央参考视图取像素，按已知相机角度估算初始位置，再用截图亮度独立拟合平移和二维仿射矩阵。脚本输出两列向量的长度比、最大与最小主伸缩之比、两轴夹角偏离 90° 的角度和匹配相关系数。横纵比接近 1 仍可能伴有整体放大、旋转或斜切。数值不用于推断真实脸型。

用 Python 3 安装 numpy、Pillow、scipy，下载并解压 people-screens，运行 `python tests/analysis/portrait_metrics.py 解压目录/screens > metrics.csv`。脚本读取原始 XCUITest PNG 和方向标记，要求横向为 2556×1178。五段使用不同参考区域，各重复三种半径评估取样敏感性。

### 边缘压缩与人物比例

保留 0 至 85% 的原 Panini 投影。85% 至 100% 在水平单位方向和垂直斜率上插值，水平方向重新归一化。100% 默认走墨卡托分支。设长边半视角 h，屏幕位置 x、y 按长边的半长归一化，射线为 (sin(xh), sinh(yh), cos(xh))。沿同一纬度的局部放大率与经度无关。高纬度仍会放大，画面离轴转动仍可能使人物倾斜，局部保角不能消除旋转。横屏 2556×1178、视野 118° 时，中央纵向视野从 56.3° 变为 52.4°。原片模式不变。

新截图序号 1、2、6 对应旧默认档的居中、侧边、偏下角，5、4、7 对应新默认档相同机位。0、3 是旧默认正前和零压缩侧边。分析脚本按各自居中图比较，旧的两段素材归档需用 49e7220 的脚本。
