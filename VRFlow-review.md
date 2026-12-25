# VRFlow 代码审查与修复验收

审查对象为 [zjt485/vr-player 的 9f5f8cd](https://github.com/zjt485/vr-player/commit/9f5f8cd2074afb8da614dc7edda683245f7cd972)，与 7efecc1 相比有 54 个文件变化。本次仅新增审查报告和回归测试，播放器源码、仓库可见性和 Pages 设置均未改动。

**结论**　标准 VR180 左右眼取样及直线透视可以进入试用。正式使用前优先解决静音恢复、播放授权、纹理失败与柱面比例这四项。8K 流畅度仍待真机测量。

## 给 DSH 的执行说明

> 在当前项目上按本报告 A、B、C、D 的顺序做小范围修复，再处理 E、F、G、H。保留已有用户修改。开始前运行随附测试确认基线。按功能修复，不删断言，不用隐藏问题的方式使测试通过。如重构使测试钩子变化，保持同等行为覆盖。修完同时跑原测试与新增测试，更新 PROGRESS.md 和 ARCHITECTURE.md 并为应用缓存更新版本。汇报真实通过数、未验证项与影响文件。不要公开仓库、部署网站或上传本地视频。

[VRFlow-review.test.mjs](./VRFlow-review.test.mjs) 已放在项目根目录，与 package.json 同级。沿用仓库的测试浏览器和合成素材。首次使用安装开发依赖，已安装可跳过 npm ci。默认测试脚本不包含新增文件，需单独运行。

```shell
npm ci
node --test VRFlow-review.test.mjs
npm test
```

## 高优先级

### A　静音记录恢复之前已经开始有声播放

位置为 [main.js 1119–1162 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/main.js#L1119-L1162) 以及 [config.js 33 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/config.js#L33)。

重开已经静音并保存进度的视频。把读取记录延迟 800 ms，浏览器在 0.014 至 0.665 秒期间多次报告播放中且 muted 为 false，之后才切回静音。测的是媒体元素状态，测试进程本身关闭了扬声器输出。用户可能在画面出现前听到片头。

建议先静音加载，核对当前文件身份并恢复位置、用户选择和音量，再允许出声。若解除静音被浏览器限制，保留明确的点按入口。对快速换片和返回首页，应取消旧任务。验收要覆盖首次播放与整个加载期间，不能只在恢复完之后读 muted。

### B　播放权限与首帧相互等待

位置为 [main.js 418–422 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/main.js#L418-L422)、[1437–1442 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/main.js#L1437-L1442)、[1549–1561 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/main.js#L1549-L1561) 和 [index.html 405 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/index.html#L405)。

模拟首次 play() 被拒并让 readyState 停在 1，即只有元数据。此时 needsPlayGesture 与 loading 同时为真，中央播放入口被隐藏，底部播放又被 loading 拦截。实际点击没有触发第二次 play()。仓库原有测试只模拟拒绝，仍允许首帧加载，所以没有覆盖此分支。

将等待用户手势和等待首帧分开。被拒后即使没有首帧也要显示可点击入口，按钮处理函数中直接重试 play()，成功后再进入首帧等待。验收时先维持元数据状态，再通过真实点击允许首帧到达。此项是条件模拟，尚未在 iPhone 实机确认出现概率。

### C　显存分配失败后持续重试，视频仍在播放

位置为 [renderer.js 248–327 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/renderer.js#L248-L327)、[main.js 1462–1494 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/main.js#L1462-L1494)。

7680 × 3840 的单张 RGBA8 纹理约 112.5 MiB，尺寸通过 MAX_TEXTURE_SIZE 仍可能分配失败。注入连续 OUT_OF_MEMORY，达到第 6 次分配时依然未暂停，渲染调度仍活跃，错误卡未显示。另一次模拟中约 0.9 秒内重试 29 次。这是错误路径测试，没有真的耗尽显存。

将分配失败和可恢复的首帧未就绪分开处理。明确内存不足时停止调度、暂停媒体、释放资源，显示换低分辨率片源或手动重试。统一首次捕获与连续帧的错误处理。首次上传成功后再置 firstUploadChecked，避免失败后跳过后续验证。降低 Canvas 分辨率不能缩小源纹理。

### D、D2　柱面模式把中心物体横向拉宽

位置为 [fragment.glsl 57–65 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/shaders/fragment.glsl#L57-L65) 和 [camera.js 49–57 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/camera.js#L49-L57)。

柱面模式水平使用半视角 h 的线性角度，垂直沿用透视模式的 tan(h)。中心附近同一角尺寸的物体会呈现 tan(h)/h 的宽高比。90° 时约 1.273，130° 时约 1.890。旧像素测试同时使用了相同公式的 JS 参考实现，因此两个实现一致仍有可能变形。

独立构造半径 4° 的球面圆，输入为 1024×1024 单眼 VR180 测试纹理，直接在 1280×720 WebGL 输出中心读回直径。

| 水平视角 | 标准透视 | 柱面低畸变 |
|---|---|---|
| 90° | 90 × 90 px | 116 × 90 px |
| 130° | 42 × 42 px | 80 × 42 px |

若目标是标准柱面输出并保持中心等比例，令 h 为水平半视角弧度，柱面分支使用 ndc.y × h / aspect。同步修改 CPU 模型、垂直视场显示和视角限制。直线透视继续使用 tan(h)。用 D2 独立测量圆形，两个方向的直径差不超过 2 像素。

## 其他问题

| 用例 | 复现与影响 | 修改建议 |
|---|---|---|
| E | [main.js 1537–1542 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/main.js#L1537-L1542) 和 [2142–2143 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/main.js#L2142-L2143) 给 SVG 写 .hidden。实测播放中仍显示播放三角，未静音时仍显示静音图标，进入模拟全屏后仍显示进入全屏。 | 用 toggleAttribute('hidden', flag) 配合现有 CSS。检查计算样式或真实可见性，不能只检查 JS 属性或按钮文案。 |
| F | [main.js 1603–1605 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/main.js#L1603-L1605) 把焦点当成拖动状态。进度条获得焦点后跳到第 5 秒，松手后视频到 6.52 秒，滑块仍在 5 秒。 | 仅在主动拖动时暂停同步，在 pointerup、pointercancel、change 后恢复。保留键盘操作。 |
| G | [fragment.glsl 84–94 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/shaders/fragment.glsl#L84-L94) 与 [projection.js 85–100 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/projection.js#L85-L100) 在普通平面模式用相同 FOV 缩放射线和平面，彼此抵消。默认朝向下 40° 和 90° 在测试点均取到 u=0.75。 | 若保留缩放，固定平面尺寸参照 90°，同步修改 CPU 和 GLSL。若产品决定平面模式只做适配，禁用对应控件，并将 G 改成控件状态验收。此问题不影响 VR180 标准透视。 |
| H | [main.js 1379–1425 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/js/main.js#L1379-L1425) 用绘制次数判断流畅度，包含拖动相机时重画旧帧。模拟 30 fps 视频，每秒 10 次新帧上传、50 次相机重绘，连续 5 个窗口后画质从高清升到极致。 | 分开记录视频新帧和视角重绘。升档应要求实际新帧交付率足够，避免用重复绘制掩盖卡顿。先区分解码、上传和输出负载，避免对解码瓶颈盲目降画质。 |

## 真机验收建议

1. 在 iPhone Safari 和主屏幕模式分别选本地片，验证静音续播、拒绝自动播放后的重试、全屏、横竖屏切换、锁屏和回前台。
2. 对相同编码和片段，依次比较系统播放器、普通 video、VR180 标准透视。记录 4K、8K 30/60 fps 的实际帧率、掉帧、上传时间、发热和设备型号。先比较同一片源，再改变输出画质。
3. 检查离线重开和清除记录，确认网络请求不含视频、截图、文件名或记录。在审查版本的应用代码中没有发现向外部上传视频的逻辑。

## 运行记录

环境为 Linux、Node 24.24.0、无头 Chromium 158.0.8127.0、Playwright Core 1.62.1，使用软件 WebGL。Playwright 版本与项目锁定的 1.66.1 有差异。使用本次提交的合成影片，未使用私人影片，也没有模拟真实 8K 性能。

- 原单测 46/46 通过。
- 原浏览器测试 24/25 通过，含 VR180 真实采样、换片、上下文恢复、PWA 子路径与离线播放。唯一超时项见下。
- 新增 9 项回归测试均按预期在原提交触发断言，分别对应 8 个问题。D 和 D2 分别测 CPU 几何与真实片元渲染。B、C、H 人为设置了边界条件，A 人为延长存储等待。两类测试的数字应分开解读。

### 单列的测试时序问题

[core.test.mjs 1080 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/tests/browser/core.test.mjs#L1080) 的 requestAnimationFrame 降级测试在整套执行及单独重跑时均在 [helpers.mjs 134 行](https://github.com/zjt485/vr-player/blob/9f5f8cd/tests/browser/helpers.mjs#L134) 等待暂停超时。较小视口下直接点按按钮逻辑能暂停并重绘到第 2.5 秒。建议把帧调度测试与按钮点击测试分开，前者用确定的暂停动作验证新画面，后者验证点击确实发生在播放中。不要仅增加超时或去掉断言。

额外的同尺寸事件跟踪定位到了原因。Playwright 检查时播放约 2 秒，控制条可见。实际点击前控制条已自动隐藏，Canvas 拦截指针，Playwright 一直重试，直到 30 秒片尾才点中按钮，随后从 0 秒重播。在测试副本中只将第 1080 行换为直接调用 video.pause()，保留后续跳转和像素断言，单项通过。没有修改播放器源码。当前证据支持测试时序问题，不能据此断言 iPhone 上的暂停功能失效。
