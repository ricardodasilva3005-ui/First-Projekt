"""Runs the installed app on a connected device or emulator, in airplane mode.
Usage: python3 android/test/device.py path/to/Teilo.apk"""
import re, subprocess, sys, time, zipfile

def adb(*a, check=True):
    r = subprocess.run(["adb", *a], capture_output=True, text=True)
    if check and r.returncode: raise SystemExit(f"adb {a}: {r.stdout}{r.stderr}")
    return r.stdout

def screen():
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml", check=False)
    return adb("shell", "cat", "/sdcard/ui.xml", check=False)

def find(text, tries=40, contains=False, button=False):
    for _ in range(tries):
        for node in re.findall(r"<node [^>]*>", screen()):
            label = re.search(r' text="([^"]*)"', node)[1] or re.search(r'content-desc="([^"]*)"', node)[1]
            if button and '.Button"' not in node: continue
            if label == text or (contains and text in label):
                x1, y1, x2, y2 = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', node).groups())
                print("ok:", text, flush=True)
                return (x1 + x2) // 2, (y1 + y2) // 2
        time.sleep(1.5)
    subprocess.run("adb exec-out screencap -p > fehler.png", shell=True)
    print(screen()[:6000]); print(adb("logcat", "-d", "-t", "150", check=False))
    raise SystemExit(f"Nicht gefunden: {text}")

def tap(text, **k):
    x, y = find(text, button=True, **k)
    adb("shell", "input", "tap", str(x), str(y))

adb("install", "-r", sys.argv[1])
adb("shell", "cmd", "connectivity", "airplane-mode", "enable")
adb("shell", "am", "start", "-W", "-n", "app.teilo.mobile/.MainActivity")
find("Modell öffnen")

adb("push", "android/test/Kugel.3mf", "/sdcard/Download/Kugel.3mf")
adb("shell", "content", "call", "--uri", "content://media", "--method", "scan_volume", "--arg", "external_primary", check=False)
file_id = None
for _ in range(20):
    rows = adb("shell", "content query --uri content://media/external/file --projection _id:_display_name", check=False)
    hit = re.search(r"_id=(\d+), _display_name=Kugel\.3mf", rows)
    if hit: file_id = hit[1]; break
    time.sleep(1.5)
assert file_id, "Datei nicht im Medienspeicher"
adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-t", "application/octet-stream", "--grant-read-uri-permission",
    "-d", f"content://media/external/file/{file_id}", "-n", "app.teilo.mobile/.MainActivity")
tap("Nach Farbe teilen")
find("Farbtiefe", contains=True)
tap("Teilen")
find("Zapfen gesetzt", contains=True)
find("3 Teile", contains=True)

adb("shell", "wm", "size", "2184x1968")  # unfold
time.sleep(3)
find("3 Teile", contains=True)
adb("shell", "wm", "size", "reset")
time.sleep(3)
find("3 Teile", contains=True)

tap("Speichern")
find("Format", contains=True)
adb("shell", "input", "keyevent", "BACK")
find("3 Teile", contains=True)
tap("Speichern"); time.sleep(1); find("Zurück")
tap("Speichern")
# The system's save dialog. Its button is called SAVE or Save.
find("Kugel Teilo.3mf", contains=True)
subprocess.run("adb exec-out screencap -p > speichern.png", shell=True)
for node in re.findall(r"<node [^>]*>", screen()):
    if re.search(r' text="save"', node, re.I) and 'Button"' in node:
        x1, y1, x2, y2 = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', node).groups())
        adb("shell", "input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))
        break
else: raise SystemExit("Kein Speichern-Knopf im Systemdialog")
find("3 Teile", contains=True)
path = adb("shell", "find /sdcard/ -name 'Kugel Teilo.3mf' 2>/dev/null", check=False).strip().splitlines()
assert path, "Datei wurde nicht gespeichert"
adb("pull", path[0], "ergebnis.3mf")
config = zipfile.ZipFile("ergebnis.3mf").read("Metadata/model_settings.config").decode()
assert config.count("<part ") == 3, config
subprocess.run("adb exec-out screencap -p > ende.png", shell=True)
assert "FATAL EXCEPTION" not in adb("logcat", "-d")
print("Alles in Ordnung.", path[0])
