"""Run on a disposable, booted simulator after cap sync. The test installs a disposable loopback CA."""
import http.server
import json
import os
from pathlib import Path
import queue
import shutil
import subprocess
import sys
import tempfile
import threading
import uuid

mobile = Path(__file__).resolve().parents[1]
repo = mobile.parents[1]
device = sys.argv[1]
bundle = "earth.planetary.resonance.qa-" + uuid.uuid4().hex
reports = queue.Queue()


class Receiver(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/report":
            self.send_error(404)
            return
        reports.put(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()


def sim(*args):
    subprocess.run(["xcrun", "simctl", *args], check=True)


# Install this hook only into the scratch Xcode target. UIKit grants a bounded
# assertion; the simulator cannot supply an actual charging BGProcessing grant.
hook = """
extension OvernightRunner {
    func registerSimulatorAssertion() {
        NotificationCenter.default.addObserver(forName: UIScene.didEnterBackgroundNotification,
            object: nil, queue: .main) { note in
            guard let scene = note.object as? UIScene, scene.activationState == .background,
                  let enrollment = Enrollment.read() else { return }
            var token = UIBackgroundTaskIdentifier.invalid
            func end() {
                self.stopWorker()
                if token != .invalid { UIApplication.shared.endBackgroundTask(token); token = .invalid }
            }
            token = UIApplication.shared.beginBackgroundTask(withName: "Simulator overnight worker", expirationHandler: end)
            guard token != .invalid else { return }
            self.startWorker(enrollment)
            DispatchQueue.main.asyncAfter(deadline: .now() + 22, execute: end)
        }
    }
}
"""

with tempfile.TemporaryDirectory() as temp, http.server.HTTPServer(("127.0.0.1", 43729), Receiver) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    scratch = Path(temp)
    certs = scratch / "tls"
    subprocess.run(["sh", str(mobile / "e2e/overnight-tls.sh"), str(certs)], check=True)
    sim("keychain", device, "add-root-cert", str(certs / "test-ca.crt"))
    stage = scratch / "packages/mobile/ios/App"
    shutil.copytree(mobile / "ios/App", stage, symlinks=True, ignore=shutil.ignore_patterns("public", "xcuserdata"))
    (scratch / "node_modules").symlink_to(repo / "node_modules")
    src = stage / "App"
    with (src / "Overnight.swift").open("a") as out:
        out.write(hook)
    engine = src / "VolunteerEngine.swift"
    engine.write_text(engine.read_text().replace("        let files = VolunteerFiles", """
        context.exceptionHandler = { _, error in
            NSLog("Overnight fixture exception %@", error?.toString() ?? "unknown")
        }
        let files = VolunteerFiles"""))
    delegate = src / "AppDelegate.swift"
    delegate.write_text(delegate.read_text().replace("OvernightRunner.shared.register()",
        "OvernightRunner.shared.register()\n        OvernightRunner.shared.registerSimulatorAssertion()"))
    assets = src / "public"
    assets.mkdir()
    shutil.copy(mobile / "dist/overnight.js", assets)
    shutil.copy(mobile / "dist/ios-runtime.js", assets)
    (assets / "index.html").write_text('<script src="/enroll.js"></script>')
    subprocess.run(["node", str(mobile / "e2e/simulator/bundle-enrollment.mjs"), str(assets / "enroll.js")], check=True)
    subprocess.run(["xcodebuild", "-quiet", "-project", str(stage / "App.xcodeproj"), "-scheme", "App",
        "-destination", "id=" + device, "-derivedDataPath", str(scratch / "build"),
        "PRODUCT_BUNDLE_IDENTIFIER=" + bundle, "build"], check=True)
    sim("install", device, str(scratch / "build/Build/Products/Debug-iphonesimulator/App.app"))
    relay = None
    try:
        sim("launch", device, bundle)
        enrollment = reports.get(timeout=60)
        assert enrollment["locks"] and enrollment["records"] == 0, enrollment
        cert = certs / "test-ca.crt"
        relay = subprocess.Popen([str(repo / "node_modules/.bin/tsx"), str(mobile / "e2e/overnight-relay.ts"), enrollment["id"]],
            env={**os.environ, "NODE_EXTRA_CA_CERTS": str(cert), "OVERNIGHT_TLS_FIXTURE": str(certs)}, stdout=subprocess.PIPE, text=True)
        for line in relay.stdout:
            print(line, end="", flush=True)
            if "READY for background repair" in line:
                sim("launch", device, "com.apple.Preferences")
        if relay.wait() != 0:
            raise RuntimeError("Missing simulator background repair")
        sim("launch", "--terminate-running-process", device, bundle)
        reopened = reports.get(timeout=60)
        assert reopened["id"] == enrollment["id"] and reopened["records"] == 1, reopened
        print("Recovered background replica after relaunch. BGProcessing request submitted:", enrollment["submitted"])
    finally:
        if relay and relay.poll() is None:
            relay.terminate()
        sim("uninstall", device, bundle)
