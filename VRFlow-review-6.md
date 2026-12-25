# VRFlow 1.0.6 第六轮评审

基线为 [main 7d0f914](https://github.com/zjt485/vr-player/commit/7d0f9141e4f7adbc288f259fd8be9d2769ea9206)，对照 [1.0.5](https://github.com/zjt485/vr-player/commit/a9eb115045ec248d5520103b78f19dde0f2f667f)。GitHub Pages 部署工作流成功，本轮发布分支变更的 6 个文件与源码哈希相同。本次仅评审。

**建议保留 1.0.6 的手势和进度条改进，下一版先解决错误切眼。** 让可靠的自动识别结果可以纠正历史猜测，同时尊重手动选择。识别出空间标签不保证播放器能按镜头模型反投影。

## 可复现问题与验收条件

### P1　旧自动猜测被当成用户选择

[main.js L1422](https://github.com/zjt485/vr-player/blob/7d0f9141e4f7adbc288f259fd8be9d2769ea9206/js/main.js#L1422) 和 L2903。使用 1024×512 的单目 VR360 测试片，保留 GSpherical 标记，用无格式提示的文件名在 1.0.5 打开、返回首页。旧记录为 VR180 左右双目，manual 为 false。等待 1.0.6 缓存接管后离线重开同一文件，自动建议变为正确的 VR360 单目，实际画面仍按 VR180 双目截取。退出后 manual 变成 true。新建无历史环境打开则正确。

建议显式记录格式选择来源。仅当旧格式来自自动判断且新建议有可信证据时，更新投影、布局和相应眼别，保留静音、进度、视角等设置。手动覆盖的记录保持不变。保存时不能仅凭“当前值不同于建议”推断用户操作。现有已误标的旧记录应给出明确的重新识别入口，避免静默覆盖真实手动配置。

### P1　元数据读得慢时，调试面板与实际建议不一致

[main.js L1352](https://github.com/zjt485/vr-player/blob/7d0f9141e4f7adbc288f259fd8be9d2769ea9206/js/main.js#L1352)、L1514、L1532、L1810。将文件首次 32 字节读取延迟 1.6 秒，模拟慢读。400 毫秒后按比例猜成 VR180 双目，探测完成后 probe 已是 VR360 单目，detection 仍然错误。“采用自动建议”也不能切换到正确格式。一次打开实际发起了两次探测。

建议每次打开只创建一个探测任务。超时先允许播放，返回结果后检查文件代次，刷新自动建议、置信度和按钮。若已开始观看或操作过设置，提示一键应用，避免中途强切。禁止旧文件的迟到结果影响新文件。

### P1　自定义立体布局和镜头网格被当成标准左右等距画面

[mp4probe.js L97](https://github.com/zjt485/vr-player/blob/7d0f9141e4f7adbc288f259fd8be9d2769ea9206/js/mp4probe.js#L97) 将 st3d 模式 3 与模式 2 一起映射成左右双目。[detector.js L200](https://github.com/zjt485/vr-player/blob/7d0f9141e4f7adbc288f259fd8be9d2769ea9206/js/detector.js#L200) 仅凭 mshp 和左右布局就推断 VR180，且标为“线索明确”。当前着色器没有使用文件中的网格坐标。自定义画面可能切错眼，原始鱼眼画面仍可能严重变形。

暂时不支持网格时，明确标为待确认，保留原始对照、鱼眼和单眼选择。不要只凭标签强判为标准投影。长期支持需解析网格，并用非线性网格样片做像素测试。参考 [Spherical Video V2 的 StereoMode 与 MeshProjection](https://github.com/google/spatial-media/blob/master/docs/spherical-video-v2-rfc.md) 和 [VR180 格式第 2 节](https://github.com/google/spatial-media/blob/master/docs/vr180.md)。

### P2　不完整或冲突的线索被高估

- mp4probe.js L134。XML 有 FullPanoWidthPixels 而缺少 CroppedAreaImageWidthPixels 时，Number(null) 得到 0，导致 VR360 误判为 VR180。先校验字段存在及 0 < croppedW ≤ fullW。无有效裁剪信息时不能判定半球。
- detector.js L190–211、L267–285。将同一单目 VR360 改名为 clip_180.mp4 后，程序选择 VR180 单目并标为“线索明确”。应显示冲突，提供两个选项，降低置信度或采用可靠内嵌信息。布局可信不等于投影也可信。

## 独立验证

- 仓库现有 53 项单元、55 项浏览器测试全部通过。新增 8 个独立检查点，2 个通过，6 个未通过。Node 还会将失败的父测试计入汇总。
- 模拟移动 Chromium，横屏 932×430、竖屏 430×932、DPR 3。用同一真人全景静态测试片锁定第一帧。默认直线 90°、人物观影柱面 125° 4:3 各比较两个方向。1.0.5 与 1.0.6 四对 WebGL 输出的 PNG 哈希逐对相同。仅说明该片在相同设置下没有视觉变化。
- 7680×3840、12 fps、9 秒、双眼复制的移动全景 H.264 测试片，暂停拖动横屏 27 次输入、竖屏 26 次输入，各只定位一次。目标 7.29 秒，实际帧 7.25 秒，松手到纹理上传约 1.53 秒和 1.26 秒。没有边拖边更新视频帧。单次虚拟机结果不能推断 iPhone 硬件解码、长片和 HEVC 性能。
- 升级行为另做了跨版本离线测试。附带脚本通过注入等价旧记录复现，便于在单个工作目录测试。慢读测试注入延迟，未估计真机发生率。

## 给 Neon 的运行方法

把同包的 VRFlow-review-6.test.mjs 放到仓库根目录，需要 Node、FFmpeg、Chrome 或 Edge。必要时设置 CHROME_PATH。测试仅使用仓库自带测试素材并在临时目录封装元数据。

```sh
npm ci
npm run test:fixtures
node --test VRFlow-review-6.test.mjs
```

先复现，再修正。保留全部原测试并执行 npm test。最后用 iPhone Safari 复核左右双目、单眼、鱼眼和无格式提示的本地长片，记录实际可见范围及松手到新画面的延迟。不要上传任何用户影片。
