// Radar.app: a small native window around Radar's local server.
// Starts the server in the background if it isn't running, and shows your releases.

import Cocoa
import WebKit

let port = 8765
let base = URL(string: "http://127.0.0.1:\(port)/")!
let logFile = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Logs/Radar.log")

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var server: Process?
    var waited = 0

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.appearance = NSAppearance(named: .darkAqua)
        buildMenu()
        let cfg = WKWebViewConfiguration()
        cfg.mediaTypesRequiringUserActionForPlayback = []
        cfg.websiteDataStore = .default()
        web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.setValue(false, forKey: "drawsBackground")

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1240, height: 880),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Radar"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.appearance = NSAppearance(named: .darkAqua)   // always dark, whatever the Mac is set to
        window.backgroundColor = .black
        window.minSize = NSSize(width: 460, height: 520)
        window.contentView = web
        fillScreen()
        window.makeKeyAndOrderFront(nil)

        showMessage("Starting…", detail: "")
        ensureServer()
    }

    /// Open covering the whole screen (everything but the menu bar and the Dock), every time.
    func fillScreen() {
        if let screen = NSScreen.main ?? NSScreen.screens.first {
            window.setFrame(screen.visibleFrame, display: true)
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationWillTerminate(_ notification: Notification) {
        // The server checks Bandcamp each time Radar opens, so it stops with the app.
        if let s = server, s.isRunning { s.terminate() }
    }

    // MARK: server

    enum Probe { case radar, other, none }

    func probe(_ done: @escaping (Probe) -> Void) {
        let req = URLRequest(url: base.appendingPathComponent("api/status"), timeoutInterval: 1.5)
        URLSession.shared.dataTask(with: req) { data, resp, _ in
            var result = Probe.none
            if let http = resp as? HTTPURLResponse {
                result = .other
                if http.statusCode == 200, let data = data,
                   let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   obj["app"] as? String == "Radar" {
                    result = .radar
                }
            }
            DispatchQueue.main.async { done(result) }
        }.resume()
    }

    func ensureServer() {
        probe { p in
            switch p {
            case .radar: self.loadApp()
            case .other:
                self.showMessage("Port \(port) is taken",
                                 detail: "Another program (maybe Digger, as Radar used to be called) is using it. Quit it, then open Radar again.")
            case .none:
                do { try self.startServer(); self.waitForServer() } catch {
                    self.showMessage("Couldn't start Radar", detail: error.localizedDescription)
                }
            }
        }
    }

    func startServer() throws {
        guard let res = Bundle.main.resourceURL?.appendingPathComponent("app") else { return }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        p.arguments = [res.appendingPathComponent("server.py").path]
        p.currentDirectoryURL = res
        var env = ProcessInfo.processInfo.environment
        env["PYTHONUNBUFFERED"] = "1"
        p.environment = env
        try? FileManager.default.createDirectory(at: logFile.deletingLastPathComponent(), withIntermediateDirectories: true)
        if !FileManager.default.fileExists(atPath: logFile.path) {
            FileManager.default.createFile(atPath: logFile.path, contents: nil)
        }
        if let fh = try? FileHandle(forWritingTo: logFile) {
            fh.seekToEndOfFile()
            p.standardOutput = fh
            p.standardError = fh
        }
        try p.run()
        server = p
    }

    func waitForServer() {
        probe { p in
            if p == .radar { self.loadApp(); return }
            self.waited += 1
            if let s = self.server, !s.isRunning {
                self.showMessage("Radar stopped while starting", detail: "Details are in ~/Library/Logs/Radar.log")
                return
            }
            if self.waited > 80 {
                self.showMessage("Radar is taking too long to start", detail: "Details are in ~/Library/Logs/Radar.log")
                return
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self.waitForServer() }
        }
    }

    func loadApp() { web.load(URLRequest(url: base)) }

    func showMessage(_ title: String, detail: String) {
        let esc = { (s: String) in s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;") }
        web.loadHTMLString("""
        <html><head><style>
        :root { color-scheme: dark; }
        body { margin: 0; height: 100vh; display: grid; place-items: center; background: #000; color: #fff;
               font: 14px -apple-system, sans-serif; text-align: center; }
        h1 { font: 900 44px "Helvetica Neue", Arial, sans-serif; letter-spacing: .02em; margin: 0 0 10px; }
        p { margin: 4px 0; opacity: .65; }
        </style></head><body><div><h1>RADAR</h1><p>\(esc(title))</p><p>\(esc(detail))</p></div></body></html>
        """, baseURL: nil)
    }

    // MARK: web view

    func isLocal(_ url: URL) -> Bool {
        (url.host == "127.0.0.1" || url.host == "localhost") && url.port == port
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.allow) }
        if url.scheme == "about" || url.scheme == "data" { return decisionHandler(.allow) }
        // Bandcamp links and downloads (the CSV) open in your browser.
        if !isLocal(url) || url.path.hasSuffix(".csv") {
            if action.navigationType == .linkActivated || action.targetFrame == nil || url.path.hasSuffix(".csv") {
                NSWorkspace.shared.open(url)
            }
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { NSWorkspace.shared.open(url) }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert()
        a.messageText = message
        a.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert()
        a.messageText = message
        a.addButton(withTitle: "OK")
        a.addButton(withTitle: "Cancel")
        a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { retryLater() }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { retryLater() }

    func retryLater() {
        showMessage("Reconnecting…", detail: "")
        waited = 0
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.ensureServer() }
    }

    // MARK: menu

    @objc func reload() { ensureServer() }
    @objc func openInBrowser() { NSWorkspace.shared.open(base) }
    @objc func showLog() { NSWorkspace.shared.open(logFile) }

    func buildMenu() {
        let main = NSMenu()
        func sub(_ title: String, _ items: [NSMenuItem]) {
            let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            let m = NSMenu(title: title)
            items.forEach { m.addItem($0) }
            item.submenu = m
            main.addItem(item)
        }
        func it(_ t: String, _ a: Selector?, _ k: String, _ mods: NSEvent.ModifierFlags = .command, target: AnyObject? = nil) -> NSMenuItem {
            let i = NSMenuItem(title: t, action: a, keyEquivalent: k)
            i.keyEquivalentModifierMask = mods
            if let target = target { i.target = target }
            return i
        }
        sub("Radar", [
            it("About Radar", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""),
            .separator(),
            it("Hide Radar", #selector(NSApplication.hide(_:)), "h"),
            it("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            it("Show All", #selector(NSApplication.unhideAllApplications(_:)), ""),
            .separator(),
            it("Quit Radar", #selector(NSApplication.terminate(_:)), "q"),
        ])
        sub("Edit", [
            it("Undo", Selector(("undo:")), "z"),
            it("Redo", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            it("Cut", #selector(NSText.cut(_:)), "x"),
            it("Copy", #selector(NSText.copy(_:)), "c"),
            it("Paste", #selector(NSText.paste(_:)), "v"),
            it("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        sub("View", [
            it("Reload", #selector(reload), "r", target: self),
            it("Open in Browser", #selector(openInBrowser), "o", [.command, .shift], target: self),
            it("Show Log", #selector(showLog), "", target: self),
            .separator(),
            it("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ])
        sub("Window", [
            it("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            it("Zoom", #selector(NSWindow.performZoom(_:)), ""),
            it("Close", #selector(NSWindow.performClose(_:)), "w"),
        ])
        NSApp.mainMenu = main
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.activate(ignoringOtherApps: true)
app.run()
