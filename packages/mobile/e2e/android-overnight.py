"""A scheduled service must repair a missing copy with the pilot activity dead."""
import os
import re
import runpy
import subprocess
import time
from pathlib import Path

here = Path(__file__).resolve().parent
ui = runpy.run_path(str(here / "android-offline.py"))
adb, tap, wait, app = (ui[k] for k in ("adb", "tap", "wait_node", "APP"))
adb("shell", "svc", "wifi", "enable")
adb("shell", "dumpsys", "battery", "set", "ac", "1")
adb("reverse", "tcp:43728", "tcp:43728")
tap(wait(lambda _, label: label == "Settings"))
tap(wait(lambda _, label: "Help run Resonance" in label))
# Read the organizer ID from the rendered debug WebView. Accessibility
# snapshots can omit a code element below the emulator's keyboard/viewport.
pid = adb("shell", "pidof", app).strip()
port = adb("forward", "tcp:0", "localabstract:webview_devtools_remote_" + pid).strip()
try:
    did = subprocess.check_output(["node", str(here / "android-volunteer-id.mjs"), port], text=True).strip()
finally:
    adb("forward", "--remove", "tcp:" + port)
if not re.fullmatch(r"did:key:z[1-9A-HJ-NP-Za-km-z]+", did):
    raise RuntimeError("Missing organizer ID")
adb("shell", "input", "keyevent", "KEYCODE_HOME")
for _ in range(20):
    adb("shell", "am", "kill", app)
    if not adb("shell", "ps", "-A").split().count(app):
        break
    time.sleep(1)
else:
    raise RuntimeError("Pilot process still alive before job")
print("Confirmed pilot process exited before starting JobService", flush=True)
before = time.time_ns() // 1_000_000
handset = int(adb("shell", "date", "+%s%3N").strip())
after = time.time_ns() // 1_000_000
print("Handset minus host clock interval (milliseconds)", handset - after, handset - before, flush=True)
cert = Path(os.environ["OVERNIGHT_TLS_FIXTURE"]) / "test-ca.crt"
with subprocess.Popen(["npx", "--no-install", "tsx", str(here / "overnight-relay.ts"), did, "--restart-check"],
                      env={**os.environ, "NODE_EXTRA_CA_CERTS": str(cert)},
                      stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as relay:
    try:
        for line in relay.stdout:
            print(line, end="", flush=True)
            if "RESTART volunteer process" in line:
                old_pid = adb("shell", "pidof", app).strip()
                adb("shell", "run-as", app, "kill", "-9", old_pid)
                for _ in range(50):
                    if old_pid not in adb("shell", "ps", "-A").split():
                        break
                    time.sleep(.1)
                else:
                    raise RuntimeError("Volunteer process survived teardown")
                relay.stdin.write("killed\n")
                relay.stdin.flush()
            if "READY for background repair" in line:
                print(adb("shell", "cmd", "jobscheduler", "run", "-f", app, "7828"), flush=True)
        if relay.wait() != 0:
            print(adb("logcat", "-d", "-s", "ResonanceJob:I"), flush=True)
            raise RuntimeError("Background repair failed")
    finally:
        if relay.poll() is None:
            relay.terminate()
        adb("shell", "dumpsys", "battery", "reset")
