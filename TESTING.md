# 验收清单与执行记录

最后执行：2026-12-25。环境：Windows 11 专业版、Node 24.15.0、Chrome 159.0.8154.108 headless（SwiftShader 软件 WebGL）、测试服务器挂在 `/vr-player/`；阶段 4 另在 Edge 159.0.4402.78 通过核心 3 项子集（VR180 像素、暂停 seek、PWA 子路径），阶段 6 已用同一 Edge 版本重跑该 3 项子集并通过；阶段 7 未重跑 Edge 子集；阶段 8 未重跑 Edge 子集。**桌面无头自动化不算 iPhone 实测**；真机状态见下方“真机待测”，不要将未测项视为通过。

合成测试素材（已随仓库提供，非用户影片）：`tests/fixtures/`。`vr180-sbs-pattern.png` / `vr180-sbs.mp4` 为左右眼不同蓝/棕底色的经纬网格，带左右方向箭头、朝上箭头、中心圆环十字和角标；`vr180-sbs-long.mp4` 是 30 秒同图案；`vr180-sbs-timecode.mp4` 每秒用红/黄绿/蓝/黄方块改变中心颜色以验证 seek 重绘；另有 `flat-16x9.mp4`、`vr360-mono.mp4`、`vr360-seam.mp4`（首/末列红蓝高对比接缝）、`audio-only.mp4`（0×0 无视频轨）、`fisheye180.mp4` 与各自图案。均由 `tests/generate-fixtures.mjs` 用原创新图案 + FFmpeg/libx264/AAC 生成，无受版权依赖。

## 可计算的基准

- [x] 未旋转时输出中心命中眼内 `(0.5, 0.5)`。LR 布局左右眼分别命中整图 `(0.25, 0.5)`、`(0.75, 0.5)`。
  - 证据：`tests/unit/projection.test.mjs`；浏览器 `VR180 SBS real pixels...` 实测中心白色标记，真实 shader 与解码双线性参考最大差 ≤8（多数点 0–1）；右眼 u=0.75。Mono/TB/BT 的 CPU 与 shader 像素对照在 `Shader parity...` 中通过。
- [x] VR180 正 yaw 45° 中心眼内 `u=0.75`；正 pitch 30° 中心 `v=1/3`；分别单独测试；VR360 正 yaw 45° 中心 `u=0.625`。
  - 证据：上述单测和 `VR180 SBS real pixels...`、`Projection modes...`。VR360 yaw45 像素与 CPU 映射一致。另有 yaw −41°/pitch 53° 非对称箭头采样，确认没有纵轴翻转或镜像。
- [x] 16:9 且水平 90° 时垂直约 58.72°；正前方、四边、反向布局、越界、镜头圆心、极点和接缝，有限值与可见性。
  - 证据：`verticalFovDegrees(90,16/9)=58.715507`；VR180 四边/四角采样可见且与参考一致；yaw 120° 越界为 `[5,8,14]` 背景不串眼；VR180 边界限制开启后中心 yaw 释放/钳制至 45°、主视锥可见；SBS RL 左右交换和右眼采样一致；VR360 yaw 180° 接缝周围点有限、可见且匹配参考；新增 `vr360-seam.mp4` 高对比接缝下中心像素同时混合首/末红蓝列（两通道 >90）并逐点匹配环绕双线性参考；鱼眼默认中心、镜头 FOV 60° 时中心/部分范围为背景、镜头圆心 (0.38,0.42)/半径 0.7 与参考一致，圆心 (0,0) 合法值 CPU/shader 一致；极点/中心奇点 CPU 有限。Poles/pole pixel 仅 CPU 层，真实 shader 在可见球面域内像素回归通过。
- [x] CPU 数学单测和真实 shader 像素抽样交叉验证；直线、方向、镜像和串眼；允许少量读回且不进生产循环。
  - 证据：CPU 单测 48 项；浏览器 `getReferenceChecks` 对同一 `<video>` 帧做 2D Canvas 双线性参考（参考 NDC 取实际读像素中心，VR360 镜像首末列混合，避免半像素参考偏差），对真实 `gl.readPixels` 比较；覆盖 yaw/pitch/roll、非对称箭头、LR/RL/eye、越界、VR360 接缝、鱼眼、校准偏移/旋转、Mono/TB/BT、三种观看投影；生产路径无 `getImageData`/逐帧读回，`?test=1` 钩子只供诊断。

## 自动化（桌面 Chrome、非真机）

- [x] **暂停拖动、seek、缩放、复位、视角锁定/防误触锁、后台/可见性处理、切换视频十次、普通视频、不支持编码**（桌面自动化；真机锁屏/来电等见下）。
  - 证据：`Mouse drag, wheel, arrow keys, double-click reset, view lock and anti-touch lock`；`Paused seek immediately redraws...`（时间码尝试 0.6/1.6/2.6/3.6 s，每次暂停 seek 后 `frameUploads` 增加、四色中心两两差异 >120）；`Transport controls...`；`Switching files 10 times...`（blob 创建 11/释放 10、`liveTextures=1`）；`WebGL context loss/restore...`；`play() rejection... bad media...`；`Phone portrait... real two-finger pinch...`；`Orientation changes...`。
- [x] **横竖屏排版、竖屏底部抽屉/横屏侧边抽屉、DPR 限制**：竖屏 393×852 底部抽屉、横屏 852×393 右侧抽屉；固定比例自适应/16:9/21:9/4:3/1:1/9:16 与铺满、**非对称安全区 59px/34px** 下 adaptive 视口上下居中、fill 忽略安全区，画布映射无拉伸；DPR 3 下 smooth/standard/hd/ultra 预算与 auto 上限实测。自动画质期望帧率按播放倍速换算（单测 0.5×/0.75×/2×，另手动 480×270 验证 0.5× 不误降档）。
  - 证据：`Aspect presets...`、`Phone portrait...`、`Orientation changes...`。
- [x] **全屏为单 Canvas 画面**：桌面 Chrome 原生元素全屏 `document.fullscreenElement === #stage`，Canvas/控制条均在舞台内、隐藏 `<video>` 仅 ≤2px 目标；模拟元素全屏 API 不可用时 CSS 铺满并匹配真实像素、退出恢复。
  - 证据：`Native container fullscreen...`、`Fullscreen: probing fails cleanly...`。
- [x] **/vr-player/ 下首次加载、缓存后离线重开、资源升级、清除记录、重选文件恢复；检查外传**。
  - 证据：`Sub-path service worker...` 从 sw.js 读取当前版本并模拟下一 patch（当前 `1.0.4→1.0.5`）旧缓存删除、离线 reload、离线选本地文件并得真实 VR180 中心像素；`window.__vrflowTest` 记录删除与 reload 无恢复；页面请求仅同源 `/vr-player/` 资源与本地 blob 媒体、全部 GET 无请求体，无外站/媒体 HTTP 请求；Service Worker 缓存不含 mp4、测试文件、blob/data/查询串。`Per-file records...` 验证同文件配置/进度恢复、新文件不继承旧配置。
- [x] **IndexedDB 不可用、记录身份冲突/白名单**：`indexedDB=undefined` 时播放与投影正常、设置提示“本地记录暂不可用”；同元数据不同采样内容得到不同 ID；记录无 Blob/URL/字节。
  - 证据：`IndexedDB unavailable...`、`tests/unit/storage.test.mjs`。
- [x] **其他浏览器生命周期**：rVFC 缺失时降级 rAF（仅 `currentTime` 变化才上传）、`WEBGL_lose_context` 丢失/恢复重绘、模拟 `document.hidden` 停止出帧/恢复 capture。
  - 证据：`requestAnimationFrame fallback...`、`WebGL context loss/restore...`；另有丢失上下文期间换片不报伪纹理上限、恢复后继续的用例。第二轮起 rAF 的 `videoFps` 在有可用总帧/丢帧计数时以其增量封顶，无可靠计数时标注估算并且不驱动自动升档。
- [x] **特殊错误分支**：`NotAllowedError` play 拒绝显示轻触播放并可恢复（只有元数据、首帧未到时也保留可点入口）；坏 MP4 显示可操作错误并返回首页；将测试实例的 `maxTextureSize` 设为 512 模拟源纹理超上限，出现“源视频超过纹理上限/降低 Canvas 输出画质不会解决”的文案；注入 WebGL `OUT_OF_MEMORY` 时暂停/停调度/释放纹理/显示“显存不足”与“重试渲染”，恢复 GL 后点重试可恢复出帧。
  - 证据：`play() rejection...`、`WebGL OUT_OF_MEMORY...`、`VRFlow-review.test.mjs` 的 B/C；`audio-only.mp4` 实测提示“没有可显示的视频画面”而非纹理上限。**模拟纹理上限/显存失败只验证提示与生命周期分支，不是 8K 解码、GPU 或真机内存实测。**
- [x] **调试面板与时间口径**：默认隐藏；启用后显示真实源尺寸/编码/容器 fps/rVFC 实测 fps/渲染 FPS/视频新帧 FPS/视角重绘 FPS/丢帧/Canvas/WebGL 版本/纹理上限/投影、姿态、上传与着色 CPU 提交 EMA/纹理计数/帧回调/瓶颈提示；GPU 明确显示“不可用（本项目未接入 GPU 计时）”，不把 CPU 提交时间冒充 GPU；自动画质只按视频新帧交付率与输出负载决定，解码/源上传瓶颈窗口保持中性。证据：`Debug panel is hidden by default...`、`tests/unit/performance.test.mjs`、`VRFlow-review.test.mjs` 的 H。

## 审查报告回归（阶段 5，1.0.1）

- [x] **A 静音首播**：延迟 800ms 读记录期间每秒多帧 `playing/timeupdate` 始终 muted，记录恢复后才允许出声；先恢复位置再 `setMuted(state.muted)`；换片/回首页由 generation 取消旧任务。
- [x] **B 手势与首帧分离**：首次 `play()` 被拒且 `readyState` 停在 1 时，`#playPrompt` 仍显示；真实点击触发第二次 `play()` 并最终出帧。
- [x] **C 显存失败**：持续注入 `OUT_OF_MEMORY` 后第 1 次分配即停（≤5 次上限）、暂停、`pipelineActive=false`、`errorActive=true`，错误卡含换低分辨率/重试；恢复 GL 后重试成功。
- [x] **D/D2 柱面比例**：CPU 在 90/110/130° 中心宽高比差 <0.5%；独立 4° 球冠 GLSL 在直线/柱面、90/130° 的宽高差 ≤2 px。
- [x] **E 图标**：播放/静音/全屏真正切换渲染 DOM（computed style 验证），不是只改 JS 属性。
- [x] **F 进度条**：获得焦点后跳到第 5 秒，播放超过 6.3 秒时滑块跟随；松手/pointercancel/change 恢复同步，键盘仍可用。
- [x] **G 平面缩放**：固定 90° 参考平面后，40° FOV 的中点采样比 90° 更靠中心（`sample(40) < sample(90)-0.01`），CPU 与 GLSL 一致。
- [x] **H 自动画质**：30fps 视频仅 10 次新帧/s + 50 次相机重绘/秒连续 5 窗口不再升档；`videoFps`/`redrawFps` 分开，governor 解码/上传限制窗口中性。

自动化命令与最终结果见 [PROGRESS.md](PROGRESS.md)：修复后 `node --test VRFlow-review.test.mjs` 9/9、`npm test` 中 48 项单测 + 26 项浏览器用例全部通过；修复前审查回归为 0/9。实际结果以最后一次命令输出为准（每次改动重跑）。独立复核的 7 条发现及修复记录见 PROGRESS.md 阶段 4。

## 审查报告回归（阶段 6，1.0.2）

- [x] **I 加载期不覆盖记录**：读 `getRecord` 被阻塞时返回首页（随附回归）或切换文件/隐藏页面（新增浏览器用例），IndexedDB 里的原记录保持 12 s / yaw 35° / 有声；旧异步读取释放后不改变新文件资格。正常恢复后改 yaw 22° / 1.5 s 再返回会保存新值。
  - 证据：`VRFlow-review-2.test.mjs` I、`tests/browser/review2.test.mjs` 保存资格用例。
- [x] **J 起播位置**：新片在 1.8 s 记录延迟下首次成功上传时间 <0.5 s；2 s 短片在 3 s 延迟下预播已暂停、未 `ended`、首次上传 <0.5 s；保存位置续播首帧命中约 12 s；片尾记录归零并从 0 重开。既有保存静音、自动播放被拒轻触重试用例继续通过。
  - 证据：`VRFlow-review-2.test.mjs` J、`tests/browser/review2.test.mjs` 起播用例、`VRFlow-review.test.mjs` A/B。
- [x] **K 首帧后的持续 GL 错误**：成功上传 ≥2 帧后把 `texSubImage2D` 偏移设为越界，2.5 s 内进入 `errorActive=true`、媒体暂停、`pipelineActive=false` 并给出重试；失败上传不再计入成功帧；上下文丢失仍只走“图形上下文恢复中…”提示。
  - 证据：`VRFlow-review-2.test.mjs` K、`tests/browser/core.test.mjs` 上下文丢失/恢复用例。**GL 错误为测试注入，不是正常片源或真实显存耗尽。**
- [x] **L 唤醒锁生命周期**：注入上传异常后已取得的模拟锁 `release()` 被调用且 `wakeLock` 清空；异步申请在错误/暂停后迟到返回时也会立即释放（新增用例）。
  - 证据：`VRFlow-review-2.test.mjs` L、`tests/browser/review2.test.mjs` 迟到锁用例。**为模拟锁，真机按系统设置自动锁屏未测。**
- [x] **M rAF 兼容统计**：禁用 rVFC、30 fps 片 0.5× 播放 2.2 s，`stats.videoFps` 不超过实际总帧速率 +2 fps；无 `getVideoPlaybackQuality` 时 `videoFpsEstimated=true`，调试面板显示“rAF 估算，帧计数不可用”，且不驱动 auto 升档；暂停 seek 强制重绘与 rVFC 主路径未变。
  - 证据：`VRFlow-review-2.test.mjs` M、`tests/browser/review2.test.mjs` 估算用例、`tests/browser/core.test.mjs` rAF 回退用例。

自动化命令与最终结果见 [PROGRESS.md](PROGRESS.md)：修复后第二轮 `node --test VRFlow-review-2.test.mjs` **5/5**（修复前 0/5）、旧回归 **9/9**、`npm test` **48 单测 + 30 浏览器用例全部通过**。版本与 Service Worker 缓存统一为 **1.0.2**。上述均为 Windows 11 + Chrome 159 headless SwiftShader 桌面结果；无新增真机结论。

## 审查报告回归（阶段 7，1.0.3）

- [x] **N 慢首帧/停滞重试**：模拟首次预播请求挂起（`readyState` 仅元数据），记录/定位完成后仍会发出静音取帧请求，首帧成功上传并绘制前媒体保持静音；超过 1.8 s 未出帧显示“重试取帧”入口，点击后真实 `play()` 出帧并最终恢复保存的静音状态。等待期间切片、返回首页、重复播放切换都能放弃旧 generation/计时器而不残留 loading 或对话框。
  - 证据：`VRFlow-review-3.test.mjs` N；`tests/browser/review3.test.mjs` 的“First-frame stall…”、“Switching files while the first frame is pending…”、“Going home while the first frame is pending…”、“Repeated play toggles…”；既有 B/J 回归仍通过。
- [x] **P 读取记录失败保护**：让下一次 `getRecord` 抛出 UnknownError（读写其余正常），媒体元素保持静音、`canSaveCurrent()=false`、`errorActive=false`，返回首页后原 12 s / yaw 35° / muted 记录不变；点“重试读取”成功后按旧配置/位置续播并可继续保存新调整；连续失败后“静音从头播放”才从头开始并覆盖保存；`indexedDB=undefined` 时仍可播放/投影（旧用例通过）。
  - 证据：`VRFlow-review-3.test.mjs` P；`tests/browser/review3.test.mjs` 的记录重试与重复失败后静音从头用例；`tests/browser/core.test.mjs` IndexedDB 不可用用例。**故障为测试注入，不是真机存储故障。**
- [x] **O 定位失败/超时不丢进度**：拒绝 12 s 的 `currentTime` 赋值时，`positionAtStart` 返回 `seek-rejected`，不把回退到 0 当作成功，`canSaveCurrent()=false`、隐藏原记录不动、保持静音和给出“重试定位/从头播放”选择；恢复 seek 后重试成功回到 12 s；用 2 s 无 `seeked` 模拟超时同样进入失败分支并非静默成功；明确选择从头播放后才按 0 保存新记录（保留原视角配置）。
  - 证据：`VRFlow-review-3.test.mjs` O；`tests/browser/review3.test.mjs` 的拒绝 seek、seek 超时、从头选择三用例。
- [x] **Q 按片源代次管理唤醒锁**：第一段片源的 `wakeLock.request()` 挂起时切到第二段，第二段仍会发出请求并恰好持有有效锁；旧请求迟到返回的锁立即释放；权限拒绝不会轮询重试，之后切到新片（允许）可正常获取锁。
  - 证据：`VRFlow-review-3.test.mjs` Q；`tests/browser/review3.test.mjs` 的拒绝/后续允许用例；`review2.test.mjs` 迟到锁释放用例。**为模拟 Wake Lock，非真实系统锁。**
- [x] **R rVFC 帧率不被停滞辅助计数压低**：保留真实 `requestVideoFrameCallback`，把 `getVideoPlaybackQuality` 总帧/丢帧固定为 0，约 2.1 s 的确认窗口仍有真实回调/上传，`stats.videoFps` 不再被压到 1；`videoFpsEstimated=false`，`uploadsPerSecond` 独立保留；新增的 `videoFrameDeliveries` 只计成功绘制的新帧回调，不计暂停抓帧/相机重绘。
  - 证据：`VRFlow-review-3.test.mjs` R；`tests/browser/review3.test.mjs` rVFC 停滞辅助计数用例。
- [x] **S rAF 兼容路径扣除丢帧**：1 s 窗口总帧 +30、丢帧 +18、上传 60 时上限为 `max(0,30−18)/1+1≈13`，`uploadsPerSecond` 仍约 60，`stats.droppedDelta=18`；零丢帧用 30+1 上限，部分丢帧为 12+1；计数回退/停滞/API 不可用时 `videoFpsEstimated=true` 且跳过 governor，下一窗口可恢复。
  - 证据：`VRFlow-review-3.test.mjs` S；`tests/browser/review3.test.mjs` 的零丢帧/部分丢帧/计数重置/停滞/API 不可用用例。

自动化命令与最终结果见 [PROGRESS.md](PROGRESS.md)：修复后第三轮 `node --test VRFlow-review-3.test.mjs` **6/6**（修复前 0/6）、前两轮 **14/14**、`npm test` **48 单测 + 42 浏览器用例全部通过**（30 个原有 + 本轮 review3 新增 12 个）。版本与 Service Worker 缓存统一为 **1.0.3**。上述均为 Windows 11 + Chrome 159 headless SwiftShader 桌面结果；无新增真机结论。

## 审查报告回归（阶段 8，1.0.4）

- [x] **T 关闭连接后的读取重试**：保存 12 s、yaw 35°、静音后主动关闭应用缓存的 IndexedDB 连接并保留引用，重开同一文件进入“无法读取本地播放记录”；点“重试读取”会新建连接并续播到约 12 s，yaw 35°/静音保持，另开的新连接仍能读到原 12 s 记录（记录未损坏），第二个正常连接不会被误清。
  - 证据：`VRFlow-review-4.test.mjs` T；`tests/browser/review4.test.mjs` T。**关闭连接与 InvalidStateError 为测试注入。**
- [x] **W 短横屏记录弹窗可退出**：在 667×270 触摸视口（网页可用区域）反复注入较长的 InvalidStateError 错误并点一次重试后，记录恢复弹窗 `overflow-y:auto`，内容高于可视区；滚动后可命中并点按“返回首页（保留原记录）”，`playerActive=false` 且原 12 s / yaw 35° / muted 记录保持。
  - 证据：`VRFlow-review-4.test.mjs` W；`tests/browser/review4.test.mjs` W。
- [x] **U 从头播放后的重试仍定位 0**：模拟 12 s 续播定位失败，点“从头播放”，0 s 定位再失败时弹窗为 `startAt=0`、`explicitRestart=true`；再点“重试定位”第三次请求仍为 0（实测目标约 12→0→0），成功后从 `<2 s` 播放，yaw/静音保持。首次失败后直接重试仍在原位置由既有 review3 用例覆盖。
  - 证据：`VRFlow-review-4.test.mjs` U；`tests/browser/review4.test.mjs` U。
- [x] **V 后台返回后重新安排首帧检查**：模拟前两次 `play()` 挂起且 `readyState` 仅元数据，切后台 2.25 s 时 `firstFrameStalled=false` 且无计时器；返回前台后重新安排 1.8 s 检查并显示“重试取帧”，点按后真实 `play()` 出帧。返回前台时若用户已主动暂停（`userPausedBeforeStart=true`），不会重排检查也不显示提示。
  - 证据：`VRFlow-review-4.test.mjs` V；`tests/browser/review4.test.mjs` V、V2。**`play()` 挂起、`readyState` 与页面可见性均为测试注入/模拟。**

自动化命令与最终结果见 [PROGRESS.md](PROGRESS.md)：修复后第四轮 `node --test VRFlow-review-4.test.mjs` **4/4**（修复前 0/4）、四轮回归 **24/24**（9+5+6+4）、`npm test` **48 单测 + 47 浏览器用例全部通过**（42 个原有 + 本轮 review4 新增 5 个）。版本与 Service Worker 缓存统一为 **1.0.4**。上述均为 Windows 11 + Chrome 159.0.8154.108 headless SwiftShader 桌面结果；无新增真机结论。

## 真机待测（未执行，不算通过）

以下项没有 iPhone 真机/HTTPS 局域网环境，本轮保持未勾选、未伪造结果：

- [ ] **真 iPhone 15 Pro 及以上 Safari 与主屏幕独立模式**分别验证全屏/铺满后仍是单画面（Canvas + 控制条），不退回原始双屏 video；锁屏/解锁、来电打断、前后台切换、旋转、动态安全区/灵动岛/地址栏、低电量/权限状态。
- [ ] **真机播放/音频**：H.264 与 HEVC、A/V 同步、静音/实体音量键、`play()` 用户手势、暂停 seek 的体感、双指捏合/拖动/双击复位与自动隐藏手感；iOS 全屏回退提示与主屏模式表现。
- [ ] **真机性能**：依次试 4K、8K 30fps、8K 60fps（目标源如 7680×3840 / 5760×2880 / 3840×1920、H.264 或 HEVC），记录设备/系统/编码/时长/渲染尺寸/`MAX_TEXTURE_SIZE`/掉帧/发热；同设备同素材对比原生 `<video>` 与 WebGL，区分解码、源纹理上传与输出填充，再把数值填入 PROGRESS/README。不可用“桌面无头 SwiftShader”代替。
- [ ] **主屏幕/离线真机**：HTTPS 下首次缓存 → 飞行模式从主屏幕打开 → 离线选片/播放 → 发布新 SW 版本验证升级与旧缓存清理 → 清除网站数据后重选文件恢复/记录被清除；核对无隐私外传。
- [ ] **其他目标浏览器**：macOS Safari、Android Chrome、Windows Edge（可另设 `CHROME_PATH` 跑同一套自动化，但不能代替真机 Safari）。

## 本机未覆盖/已知边界

- 未开启 GitHub Pages、未改仓库可见性或做任何上传；子路径验收由本地 `tests/serve.mjs` 模拟，真实 Pages 域名/HTTPS 行为需部署后复核。
- MP4 稀疏探测已支持常见 `st3d`、`sv3d`（`equi`/`ytmp`/`mshp`）与 `GSpherical` XMP 空间元数据；WebM/MKV 容器空间元数据仍未解析，无元数据且无关键字时按宽高比建议并标“不确定”。“未知”字段在调试面板显示不可用。
- 1.0.6 新增真实 VR 影片实播回归（`tests/browser/playback-audit.test.mjs` 6 项 + `tests/unit/mp4probe.test.mjs` 3 项 + `detector.test.mjs` 新增 2 项）：失焦后手势复位、AB 优先于原生 `video.loop`、加载期禁用进度条与切后台清空拖动状态、`ended` 回退清除重播遮罩、“人物观影”预设撤销态同步、视角锁定轻触不误弹提示。
- 1.1.0 新增：第六轮独立评审回归 `VRFlow-review-6.test.mjs`（9/9 通过：旧自动猜测纠正、手动保留、单次探测与慢读刷新、`st3d mode 3`、`mshp` 不强判、缺失裁剪字段防误判、文件名与元数据冲突降级）；新投影与校准单测 `tests/unit/panini-stereo.test.mjs`（7 项）与 `tests/unit/fisheye-calib.test.mjs`（2 项）；新浏览器 E2E `tests/browser/projections-v11.test.mjs`（Panini/Stereographic GPU 8×8 像素对照、取景模式/单眼切换/小地图、4 种鱼眼光学模型 GPU 对照、左右眼独立校准、半自动圆域分析、5 套一键预设与全局默认、进度条预览与 8K 降级保护）。完整量化对比见 `PROGRESS.md` 阶段 10（桌面模拟 932×430 / 430×932 / 393×852 / 852×393 DPR 3，非真机 iPhone）。
- 不支持 HLS/DASH/MSE 分片网络源、转码导出、AI 追踪/运镜、NAS、字幕；不做头显/WebXR 双目渲染或 Panini 专有格式。
- 自动化无头软件 WebGL 的约 15 fps 只用于验证自动降档路径，不代表任何真机性能。
