import Capacitor
import UIKit

@objc(RelayPowerPlugin)
final class RelayPowerPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "RelayPowerPlugin"
    let jsName = "RelayPower"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]
    private var observing = false
    private var previouslyMonitoring = false

    private func snapshot() -> JSObject {
        let state = UIDevice.current.batteryState
        return ["external": state == .charging || state == .full]
    }

    @objc private func changed() {
        notifyListeners("powerChanged", data: snapshot())
    }

    @objc func start(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if !self.observing {
                let device = UIDevice.current
                self.previouslyMonitoring = device.isBatteryMonitoringEnabled
                device.isBatteryMonitoringEnabled = true
                NotificationCenter.default.addObserver(self, selector: #selector(self.changed),
                    name: UIDevice.batteryStateDidChangeNotification, object: nil)
                self.observing = true
            }
            call.resolve(self.snapshot())
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.observing {
                NotificationCenter.default.removeObserver(self)
                UIDevice.current.isBatteryMonitoringEnabled = self.previouslyMonitoring
                self.observing = false
            }
            call.resolve()
        }
    }
}

final class ResonanceBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(RelayPowerPlugin())
        bridge?.registerPluginInstance(OvernightPlugin())
    }
}
