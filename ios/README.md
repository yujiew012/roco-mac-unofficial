# iPad 实验版

用 Swift 和系统自带的 WebKit 运行官方页游，Flash 部分由 [Ruffle](https://ruffle.rs/) 模拟。

> **这一版没有在真 iPad 上测试过，可能打不开或中途闪退。**
> 非官方项目，与腾讯公司无关，也未获其授权。使用第三方客户端可能有账号风险，请自行判断。

## 目前的情况

- 同一套核心代码在 M4 Mac 的 WebKit 里能登录、选区、进地图，约 14–21 帧，战斗没有测过。
- 进地图后内存约 2 GB。iPad 内存不够时，系统会直接关闭游戏页面，画面变空白，左上角会有提示。内存小于 8 GB 的机型不建议尝试。
- 没有做触屏适配：按钮偏小，也没有鼠标悬停。聊天等文字输入可能弹不出键盘。
- 切到后台后连接可能会断，需要重新加载。
- 需要 iPadOS 17 或更高版本，不支持 iPhone。

## 安装

安装包没有签名，不能下载后直接安装。

**自己编译（推荐）**：需要 Mac、Xcode 16 或更高版本、Node.js 22.12 或更高版本。

1. 在仓库根目录运行 `npm install`。
2. 用 Xcode 打开 `ios/RocoPad.xcodeproj`，在 Signing & Capabilities 里选择自己的 Team。
3. 如果提示 Bundle Identifier 不可用，换成一个自己的。
4. 连接 iPad，点运行。

**用现成的安装包**：在 [Releases](../../../releases) 下载 `.ipa`，用第三方签名工具以自己的 Apple ID 签名安装。这类工具会用到你的 Apple ID，请自行判断是否信任。

免费 Apple ID 签名的应用 7 天后会失效，需要重新安装。

## 登录

使用腾讯官方的 QQ 登录页，应用不读取也不保存密码。二维码要用另一台设备上的手机 QQ 扫描。登录状态只保存在 iPad 上，删除应用即可清除。

## 反馈

请附上 iPad 型号、系统版本，以及"文件"应用里"我的 iPad → 洛克王国非官方 → diag.txt"。日志会去掉网址参数，不记录通信内容，发之前请先看一遍。

## 许可

代码使用 [MIT](../LICENSE) 许可。内含 Ruffle（MIT / Apache-2.0）和思源黑体 Noto Sans SC（[SIL OFL 1.1](RocoPad/NotoSansSC-OFL.txt)）。不含游戏素材。
