import BackgroundTasks
import Capacitor
import Network
import Security
import UIKit
import WebKit

private struct Enrollment: Codable {
    let endpoint: String
    let key: String

    static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "resonance.overnight",
         kSecAttrAccount as String: "enrollment"]
    }

    static func read() -> Enrollment? {
        var request = query
        request[kSecReturnData as String] = true
        var item: CFTypeRef?
        guard SecItemCopyMatching(request as CFDictionary, &item) == errSecSuccess, let bytes = item as? Data else { return nil }
        return try? JSONDecoder().decode(Self.self, from: bytes)
    }

    static func save(_ value: Enrollment?) throws {
        let result: OSStatus
        if let value {
            let attrs: [String: Any] = [kSecValueData as String: try JSONEncoder().encode(value),
                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
            let updated = SecItemUpdate(query as CFDictionary, attrs as CFDictionary)
            result = updated == errSecItemNotFound ? SecItemAdd(query.merging(attrs) { _, v in v } as CFDictionary, nil) : updated
        } else {
            result = SecItemDelete(query as CFDictionary)
        }
        guard result == errSecSuccess || (value == nil && result == errSecItemNotFound) else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(result))
        }
    }
}

// Serve just the signed application asset in the pilot's existing storage origin.
private final class WorkerAssets: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == "localhost", url.path == "/overnight.js",
              let file = Bundle.main.url(forResource: "overnight", withExtension: "js", subdirectory: "public"),
              let data = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.fileDoesNotExist)); return
        }
        task.didReceive(URLResponse(url: url, mimeType: "application/javascript", expectedContentLength: data.count, textEncodingName: "utf-8"))
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

final class OvernightRunner: NSObject, WKNavigationDelegate {
    static let shared = OvernightRunner()
    private let identifier = (Bundle.main.bundleIdentifier ?? "") + ".overnight"
    private var grant: BGProcessingTask?
    private var worker: WKWebView?
    private var network: NWPathMonitor?
    private var deadline: Timer?
    private var powerObserver: NSObjectProtocol?
    private var foregroundObserver: NSObjectProtocol?
    private var priorPowerMonitoring = false

    func register() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: .main) { task in
            guard let processing = task as? BGProcessingTask else { task.setTaskCompleted(success: false); return }
            self.run(processing)
        }
    }

    private func schedule() throws {
        let request = BGProcessingTaskRequest(identifier: identifier)
        request.requiresExternalPower = true
        request.requiresNetworkConnectivity = true
        request.earliestBeginDate = Date(timeIntervalSinceNow: Double.random(in: 60...1800))
        try BGTaskScheduler.shared.submit(request)
    }

    func configure(endpoint: String, key: String?) throws {
        if let key {
            guard let url = URL(string: endpoint), url.scheme == "wss", url.host != nil, url.user == nil,
                  url.password == nil, Data(base64Encoded: key)?.count == 32 else { throw URLError(.badURL) }
            try Enrollment.save(Enrollment(endpoint: endpoint, key: key))
        } else { try Enrollment.save(nil) }
        finish(false)
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: identifier)
        if key != nil { try schedule() }
    }

    private func run(_ task: BGProcessingTask) {
        guard grant == nil, let enrollment = Enrollment.read() else { task.setTaskCompleted(success: false); return }
        grant = task
        try? schedule()
        task.expirationHandler = { DispatchQueue.main.async { if self.grant === task { self.finish(false) } } }
        guard UIApplication.shared.applicationState == .background else { finish(false); return }
        priorPowerMonitoring = UIDevice.current.isBatteryMonitoringEnabled
        UIDevice.current.isBatteryMonitoringEnabled = true
        powerObserver = NotificationCenter.default.addObserver(forName: UIDevice.batteryStateDidChangeNotification, object: nil, queue: .main) { _ in
            if !self.plugged { self.finish(false) }
        }
        foregroundObserver = NotificationCenter.default.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { _ in self.finish(true) }
        deadline = Timer.scheduledTimer(withTimeInterval: 90, repeats: false) { _ in self.finish(true) }
        let monitor = NWPathMonitor()
        network = monitor
        monitor.pathUpdateHandler = { path in
            guard self.grant === task else { return }
            guard self.plugged, path.status == .satisfied, path.usesInterfaceType(.wifi),
                  !path.usesInterfaceType(.cellular) else { self.finish(false); return }
            if self.worker == nil { self.startWorker(enrollment) }
        }
        monitor.start(queue: .main)
    }

    private var plugged: Bool {
        let state = UIDevice.current.batteryState
        return state == .charging || state == .full
    }

    private func startWorker(_ enrollment: Enrollment) {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(WorkerAssets(), forURLScheme: "capacitor")
        if #available(iOS 17.0, *) { config.preferences.inactiveSchedulingPolicy = .none }
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = self
        worker = view
        let args = try! JSONEncoder().encode(enrollment)
        let script = "const c=" + String(decoding: args, as: UTF8.self) + "; window.startOvernight(c.endpoint,c.key)"
        config.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        view.loadHTMLString("""
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src capacitor://localhost; connect-src wss:">
            <script src="capacitor://localhost/overnight.js"></script>
            """, baseURL: URL(string: "capacitor://localhost/"))
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { if webView === worker { finish(false) } }
    private func finish(_ success: Bool) {
        guard let task = grant else { return }
        grant = nil
        network?.cancel(); network = nil
        deadline?.invalidate(); deadline = nil
        if let observer = powerObserver {
            NotificationCenter.default.removeObserver(observer)
            UIDevice.current.isBatteryMonitoringEnabled = priorPowerMonitoring
        }
        if let observer = foregroundObserver { NotificationCenter.default.removeObserver(observer) }
        powerObserver = nil
        foregroundObserver = nil
        worker?.stopLoading(); worker = nil
        task.setTaskCompleted(success: success)
    }
}

@objc(OvernightPlugin)
final class OvernightPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "OvernightPlugin"
    let jsName = "Overnight"
    let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "configure", returnType: CAPPluginReturnPromise)]
    @objc func configure(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            do {
                try OvernightRunner.shared.configure(endpoint: call.getString("endpoint") ?? "", key: call.getString("key"))
                call.resolve()
            } catch { call.reject("Could not schedule volunteer work", nil, error) }
        }
    }
}
