# VRFlow · iPhone 测试版

在 iPhone 上直接观看本地左右双目 VR180，支持拖动环视、双指缩放、双击复位。需要 iOS 17 及以上。仅播放，不导出新视频。App 不上传文件，不保存观看历史。

## Windows 和 iPhone 安装

1. 登录 GitHub，进入 [VRFlow iOS 构建记录](https://github.com/zjt485/vr-player/actions/workflows/ios-native.yml?query=branch%3Aios-native)。打开最近一次带绿色对勾且包含安装包的运行，在 Artifacts 下载 VRFlow-unsigned，解压一次取得 `VRFlow.ipa`。保留 IPA 扩展名。构建产物保留 14 天。
2. 这是未签名的 iPhone 包。首次使用参考 [AltStore Classic 官方 Windows 指南](https://faq.altstore.io/altstore-classic/how-to-install-altstore-windows)，通过 Windows 上的 AltServer 给自己的 iPhone 安装 AltStore Classic。需要连接并信任电脑，按系统提示完成开发者模式设置。凭据只在你信任的本地签名工具里输入，仓库和构建服务都不需要 Apple 账号。
3. 把 IPA 放入 iPhone 的“文件”，保持电脑运行 AltServer 并与手机连接。在 AltStore Classic 的 My Apps 点 +，选择 IPA 进行个人签名安装。免费个人签名通常 7 天后到期，保持 AltServer 可访问并在到期前刷新。见 [AltStore 使用说明](https://faq.altstore.io/altstore-classic/your-altstore)。
4. 使用 Mac 时也可以直接用 Xcode 打开 `ios/VRFlow.xcodeproj`，选择自己的开发团队和可用的 Bundle ID，连接 iPhone 运行。

## 第一次播放

- 在“文件”中先把片源完整下载到“我的 iPhone”。点“打开本地视频”。默认是 VR180 半等距柱状投影、左右双目取左眼、118° 长边视野。
- 若看到圆形画面或边缘严重弯曲，切换到“鱼眼”，在设置里按片源调整镜头角度。鱼眼模型为等距，假设镜头位于每眼中心。若有两个重影，检查是否选择了单目或原片。
- 取景太窄可捏合缩小或增大视野，拖动画面寻找边缘内容。默认边缘压缩 100% 使用墨卡托投影，适合人物。调到 85% 可恢复上一版默认视图，横屏中央上下能多看到一些。双击回到默认方向和视野。点画面隐藏或显示操作栏。
- 对照“原片”可看完整未投影画面。它仍使用 Metal 取帧和颜色转换，不能代替系统播放器基准。
- 省电模式限制绘制长边为 1280 像素、刷新上限 30 Hz。标准模式为 2304 像素、60 Hz。两者都需要解码整个原文件。

## 建议的真机对照

在同一台手机、同一份本地文件上比较系统播放器、App 原片、VR180 三组。记录机型、系统版本、片源编码、帧率和分辨率。测试时不用分享私人片源。

1. 打开“显示性能数据”，各播放同一段 60 秒，记录稳定后的帧率。这里统计每秒提交到 GPU 的新视频帧数，不含暂停环视重绘，也不是屏幕真实呈现帧率。
2. 播放和暂停状态分别跳到 10%、80%、30%、90%、50%，再连续快速拖动。确认最终位置正确，原先暂停的保持暂停。定位耗时从松手到最终 seek 回调后首次提交新帧，包含调度开销。没有新帧时不代表定位耗时为零。
3. 检查左右眼边界、人物比例、横竖屏和缩放。再做一次锁屏返回、关闭换片、长时间播放至少 30 分钟，记录卡顿、发热、黑屏或退出情况。

## 构建和限制

在仓库根目录使用安装有 iOS SDK 和 Metal 工具链的 Mac 运行以下命令。

```sh
c++ -std=c++17 -Wall -Wextra ios/Tests/projection.cpp -o /tmp/projection && /tmp/projection
swiftc ios/VRFlow/SeekQueue.swift ios/Tests/main.swift -o /tmp/seek-tests && /tmp/seek-tests
bash ios/build.sh
```

构建脚本输出 `build/VRFlow.ipa`。推送分支 ios-native 下的 ios 代码或对应工作流变更会触发 CI。编译测试覆盖投影、定位队列、arm64 可执行文件、Metal 库及 IPA 结构。不能代替真机试播。

首版针对横向编码的本地 SDR 视频，支持左右双目或单目。未实现上下双目、旋转元数据校正、HDR 色调映射、字幕或导出。仅处理 AVFoundation 能打开并输出 8 位 NV12 的文件。系统播放流畅也不能保证 Metal 取帧路径支持同样的解码吞吐。后台自动暂停，返回后手动继续。
