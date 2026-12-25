// 核心：用系统 WebKit 运行官方页面和 Ruffle
import CryptoKit
import Foundation
import Network
import WebKit

final class GameCore: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
    static let start = URL(string: "https://17roco.qq.com/")!
    private static let socketPrefix = "wss://roco.invalid/"
    private static let versioned = try! NSRegularExpression(pattern: #"^https://res\.17roco\.qq\.com/[^?]+\?fileVersion=(20\d{10}(_\d+)?|Ava\d+)$"#)

    let resources: URL
    var onLog: (String) -> Void = { _ in }
    var onStat: (_ page: String, _ fps: Double, _ mb: Int) -> Void = { _, _, _ in }
    /// 画面被系统中断；early 表示刚加载不久就中断
    var onLost: (_ early: Bool) -> Void = { _ in }
    /// 兼容画质：用 Ruffle 较老的渲染方式，没有滤镜效果，但在默认方式会崩溃的设备上能运行
    private(set) var compat = UserDefaults.standard.bool(forKey: "compat")
    private(set) var webView: WKWebView!
    private(set) var crashes = 0
    private var links: [String: Link] = [:]

    // HTTP/2 会把同一会话的下载挤进一条连接，又慢又怕假死，所以用多个会话各开一条
    private final class Lane {
        var session = Lane.make()
        var busy = 0
        static func make() -> URLSession {
            let c = URLSessionConfiguration.ephemeral
            c.urlCache = nil
            c.timeoutIntervalForRequest = 10 // 10 秒没有新数据就算中断，随后换新连接重试
            c.httpShouldSetCookies = false // Cookie 由 WebKit 保管，下面按需带上
            return URLSession(configuration: c)
        }
    }
    private let lanes = (0..<6).map { _ in Lane() }
    typealias Done = (Int?, String, Data) -> Void
    private var waiting: [URL: [Done]] = [:] // 正在下载的素材，游戏和预下载要同一个文件时只下一次
    private let store = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("roco-assets")

    init(resources: URL, scale: Double, dataStore: WKWebsiteDataStore = .default()) throws {
        self.resources = resources
        super.init()
        try FileManager.default.createDirectory(at: self.store, withIntermediateDirectories: true)
        func text(_ n: String) throws -> String { try String(contentsOf: resources.appendingPathComponent(n), encoding: .utf8) }
        let c = WKWebViewConfiguration()
        c.websiteDataStore = dataStore
        c.userContentController.add(self, name: "roco")
        c.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "rocoFetch")
        c.mediaTypesRequiringUserActionForPlayback = []
        #if os(iOS)
        c.allowsInlineMediaPlayback = true
        c.defaultWebpagePreferences.preferredContentMode = .desktop // 官网和 QQ 登录页使用电脑版，显示二维码
        #endif
        webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 960, height: 560), configuration: c)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        #if DEBUG
        if #available(iOS 16.4, macOS 13.3, *) { webView.isInspectable = true }
        #endif

        let hosts = ["dir.17roco.qq.com"] + (0...20).map { "zone\($0).17roco.qq.com" }
        config = [
            "scale": scale, "socketPrefix": Self.socketPrefix,
            "socketProxy": hosts.map { ["host": $0, "port": 443, "proxyUrl": "\(Self.socketPrefix)\($0):443"] as [String: Any] },
        ]
        script = try text("inject.js").replacingOccurrences(of: "\n  __RUFFLE_SOURCE__\n", with: "\n" + text("ruffle.js") + "\n")
        install()
    }

    private var config: [String: Any] = [:]
    private var script = ""
    private func install() {
        config["compat"] = compat
        let json = String(data: try! JSONSerialization.data(withJSONObject: config), encoding: .utf8)!
        let u = webView.configuration.userContentController
        u.removeAllUserScripts()
        u.addUserScript(WKUserScript(source: script.replacingOccurrences(of: "__ROCO_CONFIG__;", with: json + ";"), injectionTime: .atDocumentStart, forMainFrameOnly: false))
    }
    func setCompat(_ on: Bool) {
        compat = on
        UserDefaults.standard.set(on, forKey: "compat")
        log("画质改为\(on ? "兼容" : "标准")，重新加载")
        install()
        load()
    }

    func load() { prefetch(); webView.load(URLRequest(url: Self.start)) }

    static func isGame(_ host: String) -> Bool { host == "17roco.qq.com" || host.hasSuffix(".17roco.qq.com") }
    private static func clean(_ s: String) -> String { // 日志里去掉网址参数，避免记下登录凭据
        s.replacingOccurrences(of: #"\?[^\s"']*"#, with: "?…", options: .regularExpression)
    }
    private func log(_ s: String) { let t = Self.clean(s); DispatchQueue.main.async { self.onLog(t) } }

    // MARK: 素材下载

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler reply: @escaping (Any?, String?) -> Void) {
        func answer(_ status: Int?, _ type: String, _ data: Data) {
            guard let status else { return reply(nil, "network") }
            reply(["status": status, "type": type, "size": data.count, "data": data.base64EncodedString()] as [String: Any], nil)
        }
        guard Self.isGame(m.frameInfo.securityOrigin.host), let b = m.body as? [String: String], let u = URL(string: b["url"] ?? ""), u.scheme == "https", let host = u.host else { return answer(nil, "", Data()) }
        if host == "roco.invalid" {
            let data = ["wasm", "otf"].contains(u.pathExtension) ? try? Data(contentsOf: resources.appendingPathComponent(u.lastPathComponent), options: .mappedIfSafe) : nil
            return answer(data == nil ? 404 : 200, u.pathExtension == "wasm" ? "application/wasm" : "font/otf", data ?? Data())
        }
        guard Self.isGame(host) || host == "roco-40019.sh.gfp.tencent-cloud.com" else { return answer(nil, "", Data()) }
        var r = URLRequest(url: u)
        r.httpMethod = b["method"]
        if let s = b["body"], !s.isEmpty { r.httpBody = Data(base64Encoded: s); r.setValue(b["type"], forHTTPHeaderField: "Content-Type") }
        r.setValue("https://17roco.qq.com/", forHTTPHeaderField: "Referer")
        if host == "res.17roco.qq.com", r.httpMethod == "GET" { return asset(u, answer) } // 静态素材不需要登录信息
        webView.configuration.websiteDataStore.httpCookieStore.getAllCookies { all in
            let mine = all.filter { c in
                let d = c.domain.hasPrefix(".") ? String(c.domain.dropFirst()) : c.domain
                return Self.isGame(host) && (host == d || (c.domain.hasPrefix(".") && host.hasSuffix("." + d))) && u.path.hasPrefix(c.path)
            }
            for (k, v) in HTTPCookie.requestHeaderFields(with: mine) { r.setValue(v, forHTTPHeaderField: k) }
            self.download(r, 1, answer)
        }
    }

    /// 静态素材：带版本号的存到本地，之后直接读取
    private func asset(_ u: URL, _ done: @escaping Done) {
        let s = u.absoluteString
        let keep = Self.versioned.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
        let file = store.appendingPathComponent(SHA256.hash(data: Data(s.utf8)).map { String(format: "%02x", $0) }.joined())
        if keep, let d = try? Data(contentsOf: file, options: .mappedIfSafe) { return done(200, u.path.hasSuffix(".swf") ? "application/x-shockwave-flash" : "application/octet-stream", d) }
        if waiting[u] != nil { waiting[u]!.append(done); return }
        waiting[u] = [done]
        var r = URLRequest(url: u)
        r.setValue("https://17roco.qq.com/", forHTTPHeaderField: "Referer")
        download(r, 1) { status, type, data in
            if keep, status == 200, !data.isEmpty { try? data.write(to: file, options: .atomic) }
            self.waiting.removeValue(forKey: u)?.forEach { $0(status, type, data) }
        }
    }

    /// 并行预下载常用素材（清单与 Mac 版相同）；游戏自己是逐个下载的
    func prefetch() {
        guard let d = try? Data(contentsOf: resources.appendingPathComponent("assets-seed.json")), let all = try? JSONDecoder().decode([URL].self, from: d) else { return }
        var i = 0, ok = 0, ended = 0
        let t0 = Date()
        func next() {
            guard i < all.count else { ended += 1; if ended == 5 { log("预下载 \(ok)/\(all.count)，用时 \(Int(Date().timeIntervalSince(t0)))s") }; return }
            let u = all[i]
            i += 1
            asset(u) { status, _, _ in if status == 200 { ok += 1 }; DispatchQueue.main.async { next() } }
        }
        for _ in 0..<5 { next() }
    }

    private func download(_ r: URLRequest, _ n: Int, _ done: @escaping Done) {
        let lane = lanes.min { $0.busy < $1.busy }!
        let used = lane.session
        lane.busy += 1
        used.dataTask(with: r) { data, res, err in
            DispatchQueue.main.async {
                lane.busy -= 1
                if let h = res as? HTTPURLResponse, err == nil {
                    if h.statusCode >= 400 { self.log("http \(h.statusCode) \(r.url!.absoluteString)") }
                    return done(h.statusCode, h.value(forHTTPHeaderField: "Content-Type") ?? "application/octet-stream", data ?? Data())
                }
                let retry = r.httpMethod == "GET" && n < 4
                self.log("素材下载\(retry ? "中断，重试 \(n)" : "失败")：\(r.url!.absoluteString) \((err as? URLError)?.code.rawValue ?? 0)")
                // 连接可能已经假死，在原会话里重试没有用，必须换新的
                if lane.session === used { lane.session = Lane.make(); used.finishTasksAndInvalidate() }
                guard retry else { return done(nil, "", Data()) }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5 * Double(n)) { self.download(r, n + 1, done) }
            }
        }.resume()
    }

    // MARK: 页面消息与 TCP 连接

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard Self.isGame(m.frameInfo.securityOrigin.host), let b = m.body as? [String: Any], let op = b["op"] as? String else { return }
        let id = b["id"] as? String ?? ""
        switch op {
        case "log": log("页面 " + (b["text"] as? String ?? ""))
        case "stat": onStat(b["page"] as? String ?? "", b["fps"] as? Double ?? 0, b["mb"] as? Int ?? 0)
        case "lost":
            let sec = b["after"] as? Double ?? 0
            log("⚠️ 画面被系统中断，加载后 \(Int(sec)) 秒")
            onLost(sec < 60)
        case "open": open(id, b["target"] as? String ?? "", m.frameInfo)
        case "send": if let s = b["data"] as? String, let d = Data(base64Encoded: s) { links[id]?.send(d) }
        case "close": links[id]?.cancel()
        default: break
        }
    }

    private func open(_ id: String, _ target: String, _ frame: WKFrameInfo) {
        func tell(_ type: String, _ data: String = "") {
            webView.evaluateJavaScript("window.__roco&&__roco.onSocket(\(Self.quote(id)),'\(type)','\(data)')", in: frame, in: .page) { [weak self] r in
                if case .failure(let e) = r { self?.log("通知页面失败 \(type) \(e.localizedDescription)") }
            }
        }
        let p = target.split(separator: ":")
        guard p.count == 2, p[0].hasSuffix(".17roco.qq.com"), p[1] == "443" else { log("拒绝连接 \(target)"); return tell("close") }
        let link = Link(host: String(p[0]))
        links[id]?.cancel()
        links[id] = link
        let t0 = Date()
        link.onOpen = { [weak self] in self?.log("连接 \(target) 成功 \(Int(Date().timeIntervalSince(t0) * 1000))ms"); tell("open") }
        link.onData = { tell("data", $0.base64EncodedString()) }
        link.onClose = { [weak self, weak link] why in
            guard let self, let link else { return }
            self.log("连接 \(target) 关闭 \(why) 上行\(link.up) 下行\(link.down) 时长\(Int(Date().timeIntervalSince(t0)))s")
            if self.links[id] === link { self.links[id] = nil }
            tell("close")
        }
        link.start()
    }
    private static func quote(_ s: String) -> String { String(data: try! JSONSerialization.data(withJSONObject: [s]), encoding: .utf8)!.dropFirst().dropLast().description }

    // MARK: 导航

    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let u = a.request.url, h = u?.host ?? ""
        let ok = ["about", "blob"].contains(u?.scheme ?? "") || h == "qq.com" || h.hasSuffix(".qq.com")
        if !ok { log("拦截 \(u?.absoluteString ?? "")") } else if Self.isGame(h) { log("打开 \(u!.absoluteString)") }
        decisionHandler(ok ? .allow : .cancel)
    }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { log("加载失败 \(e.localizedDescription)") }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { crashes += 1; links.values.forEach { $0.cancel() }; log("⚠️ 网页进程被系统终止（多半是内存不足），第 \(crashes) 次") }
    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) { log("弹窗 \(m)"); completionHandler() }
    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) { log("确认框 \(m)（选“取消”，继续加载）"); completionHandler(false) }
}

/// 到游戏服务器的一条 TCP 连接。只记字节数，不记内容
private final class Link {
    private let c: NWConnection
    var up = 0, down = 0
    var onOpen: () -> Void = {}, onData: (Data) -> Void = { _ in }, onClose: (String) -> Void = { _ in }
    private var closed = false

    init(host: String) {
        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true
        tcp.connectionTimeout = 10
        c = NWConnection(host: NWEndpoint.Host(host), port: 443, using: NWParameters(tls: nil, tcp: tcp))
    }
    func start() {
        c.stateUpdateHandler = { [weak self] s in
            switch s {
            case .ready: self?.onOpen(); self?.read()
            case .waiting(let e), .failed(let e): self?.finish("\(e)")
            case .cancelled: self?.finish("")
            default: break
            }
        }
        c.start(queue: .main)
    }
    func send(_ d: Data) { up += d.count; c.send(content: d, completion: .contentProcessed { _ in }) }
    func cancel() { finish("") }
    private func finish(_ why: String) { if closed { return }; closed = true; onClose(why); c.cancel() }
    private func read() {
        c.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] d, _, end, e in
            guard let self, !self.closed else { return }
            if let d, !d.isEmpty { self.down += d.count; self.onData(d) }
            if end || e != nil { return self.finish(e.map { "\($0)" } ?? "对方关闭") }
            self.read()
        }
    }
}
