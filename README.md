# 洛克王国非官方 Mac 客户端

在 Apple 芯片的 Mac 上玩洛克王国页游，不需要安装 Flash，也不需要 Rosetta。

用 [Electron](https://www.electronjs.org/) 打开官方页游，用开源的 Flash 模拟器 [Ruffle](https://ruffle.rs/) 运行游戏。

> **这是爱好者制作的非官方项目，与腾讯公司无关，也未获其授权或认可。**
> 洛克王国的名称、商标和游戏内容归其权利人所有。本仓库和安装包不含游戏素材，游戏内容在运行时从官方服务器加载。
> 使用第三方客户端可能有账号风险，请自行判断。

## 安装

需要 Apple 芯片（M 系列）的 Mac，macOS 13 或更高版本。不支持 Intel Mac。

1. 在 [Releases](../../releases) 下载 `.dmg` 文件。
2. 打开后，把应用拖到"应用程序"文件夹。
3. 双击打开。应用没有经过 Apple 公证，第一次会提示无法验证，先点"完成"。
4. 打开"系统设置 → 隐私与安全性"，在页面下方找到这个应用，点"仍要打开"。

如果不放心，可以看完源码后自己[构建](#从源码构建)。

**iPad：** 有一个未经真机测试的实验版，安装方法和限制见 [ios/README.md](ios/README.md)。

## 功能

- 只显示游戏画面，随窗口等比缩放，支持全屏
- 六档清晰度（75%–200%），⌘+ 和 ⌘- 随时调节，并显示实测帧率
- 本地缓存并提前下载素材，减少加载等待
- 静音、窗口置顶、清除登录状态

不提供也不会加入变速、自动战斗等功能。

## 隐私与安全

- 使用腾讯官方的 QQ 登录页，客户端不读取也不保存你的密码。登录状态只保存在本机，可用"游戏 → 清除登录状态"删除。
- 只允许访问腾讯相关域名，其他请求一律拦截。
- 浏览器环境不能直接建立 TCP 连接，所以客户端在本机开了一个转发，把游戏的连接转给游戏服务器。它只监听 `127.0.0.1`，需要随机令牌，拒绝连接内网地址，不记录通信内容。
- 日志只在本机，每次启动清空，会去掉网址参数和凭据类字段。
- 没有任何统计或上报代码。官方网页自带的统计请求不受本项目控制。

## 已知问题

- 目前只在一台 M4 Mac 上测试过。
- 人多的地图和战斗可能卡顿，可以按 ⌘- 降低清晰度。
- 少数发光滤镜 Ruffle 还不支持，部分音效可能有轻微杂音。
- 个别活动界面可能报错或点击无反应。
- 首次启动要下载较多素材，可能需要一两分钟。

反馈问题时，请附上"游戏 → 打开日志"里的日志，发之前先看一遍，确认没有个人信息。

## 从源码构建

需要 Node.js 22.12 或更高版本。

```bash
npm install
npm start        # 直接运行
npm run build    # 在 dist/ 生成 .app 和 .dmg
```

如果 `npm start` 提示找不到 Electron，先运行 `node node_modules/electron/install.js`。

| 文件 | 作用 |
|---|---|
| `app/main.js` | 窗口、菜单、域名限制、素材缓存 |
| `app/preload.js` | 在游戏页面里注入 Ruffle |
| `app/proxy.js` | 本机 WebSocket 到 TCP 的转发 |
| `app/assets-seed.json` | 预下载的素材地址清单（只有网址） |
| `build/build.mjs` | 打包脚本 |
| `ios/` | iPad 实验版（Swift + WebKit） |

## 许可

本项目代码使用 [MIT](LICENSE) 许可，不适用于洛克王国的游戏内容和商标。

安装包内含 Electron（MIT）、Chromium（多种许可）和 Ruffle（MIT / Apache-2.0），许可全文在应用的 `Contents/Resources/licenses` 目录里。

---

**English:** An unofficial, fan-made macOS (Apple silicon) client for the Flash web game Roco Kingdom, built with Electron and Ruffle. Not affiliated with or endorsed by Tencent. No game assets are included.
