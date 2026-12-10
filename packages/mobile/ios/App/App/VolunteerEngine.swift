import Foundation
import JavaScriptCore
import CryptoKit
import Security

private func relayURLParts(_ text: String) -> [String: String]? {
    guard var url = URLComponents(string: text), let scheme = url.scheme?.lowercased(),
          let host = url.host?.lowercased(), !host.isEmpty else { return nil }
    url.host = host
    url.scheme = scheme
    if (scheme == "wss" && url.port == 443) || (scheme == "ws" && url.port == 80) { url.port = nil }
    if url.path.isEmpty { url.path = "/" }
    return ["href":url.string ?? "", "protocol":scheme + ":", "hostname":host, "username":url.user ?? "",
            "password":url.password ?? "", "search":url.query.map { "?" + $0 } ?? "", "hash":url.fragment.map { "#" + $0 } ?? ""]
}

// Each endpoint owns two atomic, device-protected files. The state payload
// is already authenticated ciphertext under the endpoint-specific key.
struct VolunteerFiles {
    let endpoint: String
    private func file(_ key: String) throws -> URL {
        let kind: String
        switch key {
        case "resonance-overnight:" + endpoint: kind = "records"
        case scheduleKey: kind = "schedule"
        default: throw URLError(.noPermissionsToReadFile)
        }
        let hash = SHA256.hash(data: Data(endpoint.utf8)).map { String(format: "%02x", $0) }.joined()
        let root = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                               appropriateFor: nil, create: true)
        return root.appendingPathComponent("volunteer-" + hash + "-" + kind)
    }
    func read(_ key: String) throws -> String? {
        let path = try file(key)
        guard FileManager.default.fileExists(atPath: path.path) else { return nil }
        return try String(contentsOf: path, encoding: .utf8)
    }
    func write(_ key: String, _ value: String) throws {
        guard value.utf8.count <= 2_000_000 else { throw URLError(.dataLengthExceedsMaximum) }
        try Data(value.utf8).write(to: file(key), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
    var scheduleKey: String { "resonance-volunteer-schedule:" + (relayURLParts(endpoint)?["href"] ?? endpoint) }
    var stateKey: String { "resonance-overnight:" + endpoint }
}

// The socket and protocol execute inside the native app's grant. No WebKit
// content process, hidden view, activity or foreground timer participates.
final class VolunteerEngine: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
    private let context = JSContext()!
    private let endpoint: String
    private var session: URLSession!
    private var socket: URLSessionWebSocketTask?
    private var events: JSValue?
    private var timers = [Int: Timer]()
    private var nextTimer = 0
    private var stopped = false

    init(endpoint: String, key: String, background: Bool, allowCellular: Bool, status: @escaping (String) -> Void) throws {
        self.endpoint = endpoint
        super.init()
        let config = URLSessionConfiguration.ephemeral
        config.allowsCellularAccess = !background && allowCellular
        config.httpShouldSetCookies = false
        session = URLSession(configuration: config, delegate: self, delegateQueue: .main)
        let files = VolunteerFiles(endpoint: endpoint)
        bind("nativeUptime", { ProcessInfo.processInfo.systemUptime * 1000 } as @convention(block) () -> Double)
        bind("nativeRead", { (name: String) -> String? in try? files.read(name) } as @convention(block) (String) -> String?)
        bind("nativeWrite", { (name: String, value: String) -> Bool in
            do { try files.write(name, value); return true } catch { return false }
        } as @convention(block) (String, String) -> Bool)
        bind("nativeRandom", { (count: Int) -> [UInt8] in
            guard count > 0 && count <= 65536 else { return [] }
            var bytes = [UInt8](repeating: 0, count: count)
            guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else { return [] }
            return bytes
        } as @convention(block) (Int) -> [UInt8])
        bind("nativeBase64", { (bytes: [UInt8]) -> String in Data(bytes).base64EncodedString() } as @convention(block) ([UInt8]) -> String)
        bind("nativeBytes", { (text: String) -> [UInt8]? in Data(base64Encoded: text).map(Array.init) } as @convention(block) (String) -> [UInt8]?)
        bind("nativeURL", relayURLParts as @convention(block) (String) -> [String: String]?)
        bind("nativeTimer", { [weak self] (fn: JSValue, ms: Double) -> Int in
            guard let self, !self.stopped else { return 0 }
            self.nextTimer += 1
            let id = self.nextTimer
            self.timers[id] = Timer.scheduledTimer(withTimeInterval: max(0.001, ms / 1000), repeats: false) { [weak self] _ in
                self?.timers.removeValue(forKey: id)
                _ = fn.call(withArguments: [])
            }
            return id
        } as @convention(block) (JSValue, Double) -> Int)
        bind("nativeCancelTimer", { [weak self] (id: Int) in self?.timers.removeValue(forKey: id)?.invalidate() } as @convention(block) (Int) -> Void)
        bind("nativeConnect", { [weak self] (target: String, callback: JSValue) in self?.connect(target, callback) } as @convention(block) (String, JSValue) -> Void)
        bind("nativeSend", { [weak self] (text: String) in
            guard let self, let ws = self.socket else { return }
            ws.send(.string(text)) { [weak self] error in
                if error != nil { DispatchQueue.main.async { self?.closed(ws) } }
            }
        } as @convention(block) (String) -> Void)
        bind("nativeClose", { [weak self] (code: Int, reason: String) in
            guard let self, let ws = self.socket else { return }
            ws.cancel(with: .init(rawValue: code) ?? .normalClosure, reason: Data(reason.utf8))
            self.closed(ws)
        } as @convention(block) (Int, String) -> Void)
        bind("nativeStatus", status as @convention(block) (String) -> Void)
        do {
            for name in ["ios-runtime", "overnight"] {
                guard let url = Bundle.main.url(forResource: name, withExtension: "js", subdirectory: "public") else { throw URLError(.fileDoesNotExist) }
                context.evaluateScript(try String(contentsOf: url, encoding: .utf8), withSourceURL: url)
                if context.exception != nil { throw URLError(.cannotDecodeContentData) }
            }
            context.objectForKeyedSubscript("startNativeVolunteer")?.call(withArguments: [endpoint, key, background, context.objectForKeyedSubscript("nativeStatus")!])
            if context.exception != nil { throw URLError(.cannotDecodeContentData) }
        } catch { stop(); throw error }
    }

    private func bind(_ name: String, _ value: Any) { context.setObject(value, forKeyedSubscript: name as NSString) }
    private func connect(_ target: String, _ callback: JSValue) {
        guard !stopped, target == relayURLParts(endpoint)?["href"], let url = URL(string: target) else { return }
        events = callback
        let ws = session.webSocketTask(with: url)
        ws.maximumMessageSize = 1024 * 1024
        socket = ws
        ws.resume()
    }
    func urlSession(_ session: URLSession, webSocketTask ws: URLSessionWebSocketTask, didOpenWithProtocol proto: String?) {
        guard ws === socket else { return }
        events?.call(withArguments: ["open", "", 0])
        receive(ws)
    }
    private func receive(_ ws: URLSessionWebSocketTask) {
        ws.receive { [weak self] result in DispatchQueue.main.async {
            guard let self, ws === self.socket else { return }
            guard case .success(.string(let text)) = result else { self.closed(ws); return }
            self.events?.call(withArguments: ["message", text, 0])
            if ws === self.socket { self.receive(ws) }
        } }
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let ws = task as? URLSessionWebSocketTask { closed(ws) }
    }
    func urlSession(_ session: URLSession, webSocketTask ws: URLSessionWebSocketTask, didCloseWith code: URLSessionWebSocketTask.CloseCode, reason: Data?) { closed(ws) }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
    private func closed(_ ws: URLSessionWebSocketTask) {
        guard ws === socket else { return }
        socket = nil
        let callback = events
        events = nil
        let reason = String(data: ws.closeReason ?? Data(), encoding: .utf8) ?? ""
        let code = ws.closeCode.rawValue
        ws.cancel()
        callback?.call(withArguments: ["close", reason, code])
    }
    func stop() {
        stopped = true
        for timer in timers.values { timer.invalidate() }
        timers.removeAll()
        events = nil
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        session.invalidateAndCancel()
    }
}
