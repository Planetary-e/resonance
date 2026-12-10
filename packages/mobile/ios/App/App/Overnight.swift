import BackgroundTasks
import Capacitor
import Network
import Security
import UIKit


fileprivate struct Enrollment: Codable {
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

final class OvernightRunner: NSObject {
    static let shared = OvernightRunner()
    private let identifier = (Bundle.main.bundleIdentifier ?? "") + ".overnight"
    private var grant: BGProcessingTask?
    private var worker: VolunteerEngine?
    private var foregroundWorker = false
    private var network: NWPathMonitor?
    private var deadline: Timer?
    private var powerObserver: NSObjectProtocol?
    private var foregroundObserver: NSObjectProtocol?
    private var priorPowerMonitoring = false

    func register() {
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            if self.foregroundWorker { self.stopWorker() }
        }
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

    func configure(endpoint: String, key: String?, initial: String?, previousSchedule: String?) throws -> Bool {
        stopWorker()
        if let key {
            guard let url = URL(string: endpoint), url.scheme == "wss", url.host != nil, url.user == nil,
                  url.password == nil, Data(base64Encoded: key)?.count == 32 else { throw URLError(.badURL) }
            let files = VolunteerFiles(endpoint: endpoint)
            if let previousSchedule, previousSchedule.utf8.count <= 256, try files.read(files.scheduleKey) == nil {
                try files.write(files.scheduleKey, previousSchedule)
            }
            if try files.read(files.stateKey) == nil {
                guard let initial else { throw URLError(.cannotDecodeContentData) }
                try files.write(files.stateKey, initial)
            }
            try Enrollment.save(Enrollment(endpoint: endpoint, key: key))
        } else { try Enrollment.save(nil) }
        finish(false)
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: identifier)
        if key != nil { do { try schedule() } catch { return false } }
        return true
    }

    private func run(_ task: BGProcessingTask) {
        guard grant == nil, let enrollment = Enrollment.read() else { task.setTaskCompleted(success: false); return }
        try? schedule()
        let visible = UIApplication.shared.connectedScenes.contains { scene in
            scene.activationState == .foregroundActive || scene.activationState == .foregroundInactive
        }
        guard !visible else { task.setTaskCompleted(success: false); return }
        stopWorker()
        grant = task
        task.expirationHandler = { DispatchQueue.main.async { if self.grant === task { self.finish(false) } } }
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

    fileprivate func startWorker(_ enrollment: Enrollment) {
        do { worker = try VolunteerEngine(endpoint: enrollment.endpoint, key: enrollment.key, background: true,
                                          allowCellular: false, status: { _ in }) }
        catch { finish(false) }
    }

    func foreground(_ endpoint: String, enabled: Bool, cellular: Bool, status: @escaping (String) -> Void) throws {
        if enabled {
            guard UIApplication.shared.applicationState == .active, let enrollment = Enrollment.read(),
                  enrollment.endpoint == endpoint else { throw URLError(.cancelled) }
            finish(false)
            stopWorker()
            foregroundWorker = true
            worker = try VolunteerEngine(endpoint: endpoint, key: enrollment.key, background: false,
                                         allowCellular: cellular, status: status)
        } else if foregroundWorker { stopWorker() }
    }

    func stopWorker() { foregroundWorker = false; worker?.stop(); worker = nil }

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
        stopWorker()
        task.setTaskCompleted(success: success)
    }
}

@objc(OvernightPlugin)
final class OvernightPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "OvernightPlugin"
    let jsName = "Overnight"
    let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "configure", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "foreground", returnType: CAPPluginReturnPromise)]
    @objc func foreground(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            do {
                try OvernightRunner.shared.foreground(call.getString("endpoint") ?? "", enabled: call.getBool("enabled") ?? false,
                    cellular: call.getBool("cellular") ?? false) { [weak self] value in
                        self?.notifyListeners("status", data: ["value": value])
                    }
                call.resolve()
            } catch { call.reject("Could not start volunteering") }
        }
    }
    @objc func configure(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            do {
                let endpoint = call.getString("endpoint") ?? ""
                let key = call.getString("key")
                let scheduled = try OvernightRunner.shared.configure(endpoint: endpoint, key: key, initial: call.getString("initial"), previousSchedule: call.getString("schedule"))
                var result: JSObject = ["scheduled": scheduled]
                if key != nil, let state = try VolunteerFiles(endpoint: endpoint).read("resonance-overnight:" + endpoint) {
                    result["state"] = state
                }
                call.resolve(result)
            } catch { call.reject("Could not schedule volunteer work", nil, error) }
        }
    }
}
