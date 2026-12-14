"""Exercise the installed debug pilot through Android accessibility UI on a disposable emulator."""
import subprocess
import time
import xml.etree.ElementTree as ET

APP = "earth.planetary.resonance.pilot"
POST = "Looking for a bike pump"


def adb(*args):
    return subprocess.check_output(["adb", *args], text=True)


def wait_node(predicate, seconds=120):
    deadline = time.monotonic() + seconds
    labels = []
    while time.monotonic() < deadline:
        adb("shell", "uiautomator", "dump", "/sdcard/window.xml")
        try:
            nodes = ET.fromstring(adb("exec-out", "cat", "/sdcard/window.xml")).iter("node")
            labels = []
            for node in nodes:
                label = node.get("text") or node.get("content-desc", "")
                labels.append(label)
                if predicate(node, label):
                    return node
        except ET.ParseError:
            pass
        time.sleep(1)
    raise RuntimeError(f"Screen did not reach expected state: {labels}")


def tap(node):
    import re
    left, top, right, bottom = map(int, re.findall(r"\d+", node.attrib["bounds"]))
    adb("shell", "input", "tap", str((left + right) // 2), str((top + bottom) // 2))


def launch():
    adb("shell", "am", "start", "-W", "-n", APP + "/.MainActivity")


if __name__ == "__main__":
    # Install-time splits are already installed. No relay or model download is available.
    adb("shell", "svc", "wifi", "disable")
    adb("shell", "svc", "data", "disable")
    launch()
    tap(wait_node(lambda node, _: node.get("class") == "android.widget.EditText"))
    adb("shell", "input", "text", POST.replace(" ", "%s"))
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    tap(wait_node(lambda node, label: label == "Find matches" and node.get("enabled") == "true"))
    wait_node(lambda _, label: label == "Saved on this phone", seconds=180)
    adb("shell", "am", "force-stop", APP)
    launch()
    wait_node(lambda _, label: label == POST)
    wait_node(lambda _, label: label == "Saved on this phone")
    print("First offline post prepared with the bundled model and recovered after relaunch.")
