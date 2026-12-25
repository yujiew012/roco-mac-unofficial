// iPad 实验版：能登录和进图，但还没有做触屏适配
import SwiftUI
import WebKit

@main
struct RocoPadApp: App {
    var body: some Scene {
        WindowGroup {
            GameScreen()
                .ignoresSafeArea()
                .persistentSystemOverlays(.hidden)
                .statusBarHidden()
        }
    }
}

private struct GameScreen: UIViewRepresentable {
    func makeUIView(context: Context) -> GameContainer { GameContainer() }
    func updateUIView(_ view: GameContainer, context: Context) {}
}

/// 网页固定按 960 宽排版，再整体缩放到屏幕大小；左上角显示诊断信息
final class GameContainer: UIView {
    private let core: GameCore
    private let hud = UILabel()
    private let menu = UIButton(type: .system)
    private var note = ""
    private let logFile = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("diag.txt")
    private var stats: [String: (fps: Double, mb: Int, at: Date)] = [:]
    private var entered: Date?
    private let time: DateFormatter = { let f = DateFormatter(); f.dateFormat = "HH:mm:ss"; return f }()

    init() {
        core = try! GameCore(resources: Bundle.main.resourceURL!, scale: 1)
        super.init(frame: .zero)
        backgroundColor = .black
        UIApplication.shared.isIdleTimerDisabled = true
        try? "".write(to: logFile, atomically: true, encoding: .utf8)

        let web = core.webView!
        web.isOpaque = false
        web.backgroundColor = .black
        web.scrollView.isScrollEnabled = false
        web.scrollView.bounces = false
        web.scrollView.pinchGestureRecognizer?.isEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        addSubview(web)

        hud.font = .monospacedDigitSystemFont(ofSize: 11, weight: .regular)
        hud.textColor = .white
        hud.backgroundColor = UIColor.black.withAlphaComponent(0.6)
        hud.numberOfLines = 0
        addSubview(hud)
        menu.setTitle("菜单", for: .normal)
        menu.showsMenuAsPrimaryAction = true
        menu.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
            guard let self else { return done([]) }
            let compat = self.core.compat
            done([
                UIAction(title: "重新加载") { _ in self.restart(); self.core.load() },
                UIAction(title: compat ? "改用标准画质" : "改用兼容画质", subtitle: compat ? "效果完整，但有的设备会崩溃；会重新加载游戏" : "没有发光等效果，更稳定；会重新加载游戏") { _ in self.restart(); self.core.setCompat(!compat) },
            ])
        }])
        addSubview(menu)
        core.onLost = { [weak self] early in
            guard let self else { return }
            // 刚打开就被中断，说明设备不支持默认渲染方式；切到后台造成的中断不算
            if early, !self.core.compat, UIApplication.shared.applicationState == .active {
                self.restart()
                self.note = "这台设备不支持标准画质，已改用兼容画质"
                self.core.setCompat(true)
            } else {
                self.note = "画面被系统中断，请点右上角“菜单 → 重新加载”"
            }
            self.refresh()
        }

        core.onLog = { [weak self] s in
            guard let self else { return }
            if s.contains("连接 zone"), s.contains("成功") { self.entered = Date() }
            self.write(s)
            self.refresh()
        }
        core.onStat = { [weak self] page, fps, mb in
            guard let self else { return }
            self.stats[page] = (fps, mb, Date())
            self.write("状态 \(page) \(fps)帧 Ruffle \(mb)MB 系统剩余 \(os_proc_available_memory() >> 20)MB")
            self.refresh()
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main) { [weak self] _ in self?.write("⚠️ 系统内存警告") }
        write("设备 \(UIDevice.current.systemName) \(UIDevice.current.systemVersion) 内存 \(ProcessInfo.processInfo.physicalMemory >> 20)MB")
        core.load()
    }
    required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0, bounds.height > 0 else { return }
        let k = min(bounds.width / 960, bounds.height / 560)
        let web = core.webView!
        web.transform = .identity
        web.bounds = CGRect(x: 0, y: 0, width: bounds.width / k, height: bounds.height / k)
        web.center = CGPoint(x: bounds.midX, y: bounds.midY)
        web.transform = CGAffineTransform(scaleX: k, y: k)
        menu.frame = CGRect(x: bounds.width - 96, y: 2, width: 90, height: 26)
        refresh()
    }

    private func restart() { entered = nil; note = "" }

    private func refresh() {
        let now = stats.filter { Date().timeIntervalSince($0.value.at) < 12 }
        let fps = now.filter { $0.key != "/" }.map(\.value.fps).max() ?? 0
        let mb = now.values.map(\.mb).reduce(0, +)
        let played = entered.map { " 进图 \(Int(Date().timeIntervalSince($0)) / 60) 分钟" } ?? ""
        hud.text = " \(Int(fps)) 帧  Ruffle \(mb) MB\(played) " + (core.crashes > 0 ? "\n 游戏被系统关闭过 \(core.crashes) 次（多半是内存不足）。画面空白时点右上角“菜单 → 重新加载” " : "") + (note.isEmpty ? "" : "\n \(note) ")
        hud.frame = CGRect(origin: CGPoint(x: 4, y: 4), size: hud.sizeThatFits(CGSize(width: max(200, bounds.width - 110), height: 100)))
    }

    private func write(_ s: String) {
        guard let h = try? FileHandle(forWritingTo: logFile) else { return }
        h.seekToEndOfFile()
        h.write(Data("\(time.string(from: Date())) \(s)\n".utf8))
        try? h.close()
    }
}
