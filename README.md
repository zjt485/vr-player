# VRFlow · iPhone 本地 VR 播放器

在电脑上用 DSH 打开本项目目录，把下面这段发给它。

> 先读 AGENTS.md、prompts/01-build.md、PROGRESS.md 和 ARCHITECTURE.md，检查现有文件，然后直接编码。先跑通 VR180 左右双目到平面单画面的最小闭环并做测试，再依次完成其余阶段。每阶段更新进度和测试结果。遇到无法实测的 iPhone 行为如实标记。不要公开部署或上传用户视频。最后按 prompts/02-review.md 自查。

建议用 DeepSeek V4.1 Flash 1214，默认 High。额度紧张时，在口令最后加上“本轮只完成第一阶段，测试后停止”。遇到确切的投影或性能问题再用 Max，附上复现步骤和调试数据。

## 文件导航

- [开发提示词](prompts/01-build.md) 包含功能、算法、UI 和部署要求。
- [专项复核提示词](prompts/02-review.md) 可交给同一模型或独立审查模型。
- [真机测试清单](TESTING.md) 用来记录播放效果和性能。
- [进度](PROGRESS.md) 和 [架构](ARCHITECTURE.md) 用于换会话后继续。

当前交付为开发说明，播放器待实现。目标是实时观看，首版不转码导出。GitHub Pages 只托管静态代码。启用前请确认仓库方案和站点可见性。
