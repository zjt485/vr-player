# VRFlow 开发提示词

以资深图形学、WebGL、媒体播放及移动端前端工程师的身份，直接完成一个能在 iPhone Safari 上运行的纯静态 VR 平面播放器。使用原创中文界面。先简述关键风险，再实现完整可运行的代码、测试和部署文档。无需为常规选型等待确认。

## 首要场景和约束

iPhone 15 Pro 及以上、Safari 和主屏幕独立模式优先，兼顾 Windows Chrome、Edge、macOS Safari、Android Chrome。目标素材包括 7680×3840、5760×2880、3840×1920，H.264 或 HEVC，30/60 fps，单文件可达数十 GB。设备和浏览器实际解码能力决定可用性，不保证 8K 流畅。用户样例是左右双目，投影尚未由原文件确认。先试 VR180 Half Equirectangular + SBS，保留鱼眼校准入口。

用 HTML5、CSS、原生 JS ES Modules、WebGL2、GLSL、HTMLVideoElement、File API、IndexedDB、Service Worker 和 Manifest。优先直接写 shader，不要求 Three.js。运行不需要后端、付费 API、框架、构建工具或在线 CDN。测试工具可单独安装。所有资源随站点提供。无账户、统计、第三方脚本或媒体上传。禁止传出文件名、截图、播放历史。不得将视频存入 IndexedDB、Service Worker 或仓库。可清空全部本地记录。

## 第一阶段 · 先跑通真实播放

1. 支持文件选择和桌面拖放。通过 URL.createObjectURL 设置 video.src，禁止整片 FileReader 或 arrayBuffer。使用 playsinline 与 webkit-playsinline，处理用户手势、play() 拒绝、元数据、音视频同步、拖动、结束、切片源、前后台恢复和错误。切换片源时取消旧回调，释放 URL 和 GPU 资源。
2. 首先实现 VR180 半等距柱状投影、左右双目切眼和原始对照。实现播放暂停、进度条、重置、视角拖动、捏合缩放和沉浸式显示。全屏保留 Canvas 与控制条，不能退回原始双屏 video。探测容器全屏能力，不支持时用 CSS 铺满可用视口并适配安全区。
3. 实现全屏三角形和片元逆映射。规定右为 +X、上为 +Y、前为 -Z。若 NDC 的 y 向上，射线为 normalize(vec3(x*tan(hFov/2), y*tan(hFov/2)/aspect, -1))。计算前转为弧度，aspect 用实际显示区域宽高比。按明确约定应用 roll、pitch、yaw，保证正 yaw 向右、正 pitch 向上。标注矩阵顺序和纹理翻转位置。
4. 对旋转后方向 d，角度 lon=atan(d.x,-d.z)，lat=asin(clamp(d.y,-1,1))。源图原点在左上时，VR180 眼内 u=0.5+lon/π，v=0.5-lat/π。超出有效半球不能采到另一眼。VR360 则 u=0.5+lon/(2π)，在眼内处理环绕。最后才按布局映射到眼矩形，控制半像素边界，避免双线性采样串眼。确保只翻转一次纵轴。不得以 CSS 裁剪、单眼拉伸替代投影。
5. 默认水平 FOV 90°，范围 40°–130°，yaw、pitch、roll 均为 0°。垂直 FOV=2*atan(tan(hFov/2)/aspect)。默认手指拖动与双指缩放，双击复位，鼠标拖动、滚轮、方向键可用。暂停时调整视角、seek 后都要立即重绘。完成后按 TESTING.md 验证中心、边缘和两眼。

## 第二阶段 · 完整播放器

- 投影和布局分开。支持 Mono、SBS LR/RL、上下 TB/BT，左右眼切换。支持 Flat、VR180、VR360、180° 等距鱼眼与自定义鱼眼视场角。等距鱼眼以光轴夹角除以镜头半视场角计算归一化径向距离，在单眼像素空间校正宽高比，处理中心奇点、镜头圆心、有效半径及圆外区域。手动校准并保存参数。
- 标准直线透视、低畸变模式（如经测试的 Panini）和原始对照均产生实际不同的画面。支持自适应、16:9、21:9、4:3、1:1、9:16 和横屏铺满。改变显示区域和投影，禁止拉伸。提供偏移、旋转、灵敏度、视角锁定和 VR180 边界限制。手势插值平滑但避免明显延迟。
- 根据可用投影元数据、尺寸、宽高比和文件名 VR180、VR360、SBS、LR、RL、TB、OU、FISHEYE、180、360、MKX、8K 推荐格式。弱线索不得强制判定，2:1 可能是 VR180 SBS 或 VR360 Mono。显示不确定状态，允许手动覆盖，优先恢复用户配置。
- 完成快进快退 10 秒、进度及总时长、静音、0.5/0.75/1/1.25/1.5/2 倍速、循环、AB 区间循环、防误触锁、换片、断点续播和重置。无法控制系统音量时提示用实体键。
- IndexedDB 使用文件名、大小、最后修改时间等生成本地标识，不全文哈希。保存播放位置、投影、布局、眼别、镜头参数、倍速和画质。页面刷新后允许重选文件恢复，不假设具有持久文件权限。处理存储失败和标识冲突。
- 原创克制的深色 iOS 界面，少量蓝色强调，半透明控制条，SVG 图标和简短中文标签。首页突出打开视频，播放时画面占主位。顶部返回、文件名、格式、设置，底部时间轴、播放、快进退、倍速、复位、全屏。播放无操作 3 秒隐藏，轻触显示，操作菜单时不隐藏。竖屏底部抽屉，横屏侧边抽屉。适配灵动岛、安全区、动态地址栏、100dvh、横竖屏、不同 DPR，触控目标至少 44×44 CSS 像素，提供可访问名称。避免宣传页和装饰性卡片。

## 第三阶段 · 性能与部署

- 检测 WebGL2、MAX_TEXTURE_SIZE、解码和视频帧 API。优先 requestVideoFrameCallback，降级到 requestAnimationFrame，只有新帧才更新视频纹理。相机变化可独立重绘。复用纹理、缓冲区及程序，避免每帧分配、CPU 逐像素、getImageData 和同步读回。处理隐藏页面、上下文丢失和恢复、重复打开和释放。
- 分离源尺寸和 Canvas 像素预算。提供自动、流畅、标准、高清、极致，考虑 720p 和 1080p 等预算，限制 DPR，动态调整带滞回。分别判断解码、源纹理尺寸、上传、着色器和填充瓶颈。超限时明确提示，不能宣称降低 Canvas 分辨率必能解决 8K 上传。
- 默认隐藏的调试面板显示源尺寸、可测编码和源帧率、渲染 FPS、丢帧、Canvas 尺寸、WebGL 版本、纹理上限、投影、双目布局、FOV、姿态、画质及可测上传时间。明确区分 CPU 提交时间与 GPU 耗时。未知项显示不可用。
- 提供 manifest.webmanifest、独立图标、apple-touch-icon、standalone、版本化 Service Worker 和旧缓存清理。仅缓存本站应用静态资源，排除 blob、视频、Range 和用户数据。已安装缓存且未被清除时可离线打开选片。
- GitHub Pages 目标为 /vr-player/ 子路径。JS、CSS、图标、Manifest、start_url、scope、Service Worker 全部正确处理相对路径。提供 .nojekyll，中文 README 补充本地启动、Pages 发布、添加到主屏幕、调参、排错和兼容性说明。保留现有启动指引。不要自行变更可见性或上线。
- 参考结构为 index.html、css/style.css、assets/icons/、js/ 下的 main、player、renderer、projection、camera、gestures、controls、detector、storage、performance 和 shaders/、tests/。按职责合理合并，避免过度抽象。

## 第四阶段 · 验收

执行 TESTING.md 和 prompts/02-review.md。自动化测试要验证实际像素和交互，不能仅验证 DOM。报告已执行命令、结果、未测项、启动和部署步骤。AI 追踪、自动运镜、MP4 导出、NAS、字幕留待后续，不在本轮引入依赖或假按钮。
