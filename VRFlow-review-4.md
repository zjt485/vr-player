# VRFlow 1.0.3 第四轮评审

审查对象为 [f5bf87d](https://github.com/zjt485/vr-player/commit/f5bf87d75225be1487393a62fcd50a501922fdf4)，与上轮交付相比有 1 次提交、13 个文件变化。已校验这些文件及前三轮独立测试脚本的 Git 对象哈希。

**建议开始 iPhone 真机试用。** 上轮 N–S 的原始复现用例均已通过。本轮剩余问题集中在故障后重试、切后台和小屏幕布局。建议先一起处理 T 和 W，避免读取失败时既无法重试，又找不到保留记录退出的按钮。

## 给 DSH 的执行说明

> 先核对分支和未提交改动，用第四轮测试确认基线。按 T、W、U、V 修复，保留现有手势、静音和记录保护策略。随附补丁是经过针对性验证的候选实现，可以按当前代码调整。先确认改动尚未合入，避免重复应用。补充长期回归并更新 PROGRESS.md、ARCHITECTURE.md 和应用缓存版本，分别报告自动化和真机结果。不要上传用户视频或开启公开部署。

把本轮测试和补丁放到 package.json 同级。已装好依赖并有合成素材时，可先执行以下两条命令。

```sh
node --test VRFlow-review-4.test.mjs
git apply --check VRFlow-review-4.patch
```

如果决定采用候选补丁且检查通过，再执行下列命令。已有同等修复时跳过应用补丁。

```sh
git apply VRFlow-review-4.patch
node --test --test-concurrency=1 VRFlow-review.test.mjs VRFlow-review-2.test.mjs VRFlow-review-3.test.mjs VRFlow-review-4.test.mjs
npm test
```

## T · 中优先级 · 重试读取仍复用已经关闭的数据库连接

[storage.js 的连接缓存和读取逻辑](https://github.com/zjt485/vr-player/blob/f5bf87d/js/storage.js#L208-L258) · [main.js 的重试入口](https://github.com/zjt485/vr-player/blob/f5bf87d/js/main.js#L1506-L1540)

先保存 12 秒、视角 35°、静音。在测试中主动关闭真实 IndexedDB 连接，保留应用的缓存引用。重开文件并点击“重试读取”，仍得到 InvalidStateError，播放器停留在弹窗。新建连接能读到原来的第 12 秒，确认记录未损坏。

建议读取发生连接无效错误时，仅清掉发生错误的那个连接，保留其他正常连接。让下一次用户重试重新打开数据库。不要将读失败当成无记录。测试通过条件为从 12 秒附近恢复，视角和静音仍正确。

## W · 中优先级 · 横屏时“返回首页（保留原记录）”可能被裁掉

[style.css 的通用对话框](https://github.com/zjt485/vr-player/blob/f5bf87d/css/style.css#L1574-L1585) · [恢复按钮](https://github.com/zjt485/vr-player/blob/f5bf87d/index.html#L418-L425)

模拟重试后出现较长的数据库错误信息。844×390 视口能点击全部按钮。667×270 触摸视口下内容高度 285 px，弹窗只能显示 230 px，overflow 为 hidden，最后一个按钮的中心无法命中，屏幕上看不到按钮文字。这里的尺寸指网页可用区域。

仅给记录恢复弹窗启用纵向滚动和长文本换行。实际点按验证能退出并保留原记录。可进一步把底层错误详情折叠，避免长英文错误挤占操作空间。

## U · 中优先级 · 选了从头播放，再次重试却回到旧进度

[main.js 的定位失败处理](https://github.com/zjt485/vr-player/blob/f5bf87d/js/main.js#L1346-L1358) · [重试与从头播放](https://github.com/zjt485/vr-player/blob/f5bf87d/js/main.js#L1538-L1573)

模拟第 12 秒续播定位失败，用户选择“从头播放”，第 0 秒定位也失败。此时弹窗说重试定位到 00:00，点击后播放器实际从约 12.01 秒开始。定位请求依次为 12、0、12。

当前重试分支重新读取原记录的位置。应传递本次失败时记录的 startAt 和 explicitRestart。验收时请求应为 12、0、0，首次选择正常续播的重试仍应回到原位置。

## V · 较低优先级 · 首帧等待期间切到后台，回来后缺少重试提示

[首帧超时检查](https://github.com/zjt485/vr-player/blob/f5bf87d/js/main.js#L1636-L1660) · [恢复前台](https://github.com/zjt485/vr-player/blob/f5bf87d/js/main.js#L2431-L2443)

模拟只能加载到元数据、前两次播放请求一直等待。切到后台超过 1.8 秒，返回前台再等约 2.45 秒，仍处于加载状态，未显示中央“重试取帧”，也没有后续检查。底部播放按钮仍可能手动恢复。

超时检查发现页面隐藏后直接退出，返回前台时若仍只有元数据，startPipeline 会提前返回。恢复时应重新安排检查，尊重用户主动暂停、已退出及已显示重试提示等状态。确认点按重试后能实际出画。

## 测试边界

| 对象 | 结果 |
| --- | --- |
| 仓库 1.0.3 | 48/48 单元测试、20/20 前三轮回归、42/42 浏览器测试（含复跑） |
| 仓库 1.0.3 的新增 T–W | 4 项均复现，按修复后行为断言，所以当前 0/4 通过 |
| 独立副本应用候选改动 | 48/48 单元、24/24 四轮独立回归、16/16 仓库 review2 和 review3 浏览器测试通过 |

浏览器套件首次运行通过 41 项，测试副本遗漏 .nojekyll 导致 1 项失败。从同一提交取回并验证原文件后，单独重跑 PWA 两项均通过。候选补丁已通过 git apply --check，仅涉及 js/main.js、js/storage.js 和 css/style.css。补丁未合入仓库，未改缓存版本，也未在补丁副本上重跑其余 26 项浏览器测试。

测试环境为 Linux、Node 24、锁定依赖 playwright-core 1.66.1、无头 Chromium 158、SwiftShader。使用仓库合成视频。T 主动关闭真实连接，U 模拟定位被拒，V 模拟首帧停滞及可见性，W 使用触摸视口和较长错误消息。不能由此推算真机出现频率。

优先在 iPhone Safari 和添加到主屏幕后的模式里，分别试播本地 4K 与 8K 文件。记录起播耗时、旋转或锁屏返回后能否恢复、音画是否同步，以及连续播放后的掉帧和发热。此次未进行真机或 8K 性能测试。
