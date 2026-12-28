#!/usr/bin/env python3
"""Sizes, start time and memory of the app, against the budgets in Architecture section 15.

    python3 scripts/baseline.py            build, then measure everything (needs a display)
    python3 scripts/baseline.py --sizes    build and check the sizes only
    python3 scripts/baseline.py --no-build use the builds from last time

Exits with 1 if a size is over its budget, or if the release contains lab commands. Times and
memory are reported, not enforced.
Linux only for now.
"""
import gzip, json, os, re, statistics, subprocess, sys, tempfile, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TARGET = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "target")).resolve()
LAB_TARGET = TARGET / "lab"  # Its own folder, so the production build stays as it is.
LAB_CONFIG = "src-tauri/tauri.lab.conf.json"  # Turns the lab on in the core and in the UI.
STARTS = 5
MB = 1_000_000


def build(target, *args):
    if "--no-build" in sys.argv:
        return
    env = {**os.environ, "CARGO_TARGET_DIR": str(target)}
    subprocess.run(["npx", "tauri", "build", *args], cwd=ROOT, env=env, check=True)


def javascript():
    """Gzipped size of the scripts the page asks for at once, and of the rest."""
    page = (ROOT / "dist/index.html").read_text()
    initial = lazy = 0
    for file in (ROOT / "dist/assets").glob("*.js"):
        size = len(gzip.compress(file.read_bytes()))
        if file.name in page:
            initial += size
        else:
            lazy += size
    return initial, lazy


def saving_power():
    """On battery the processor may run at a quarter of its speed."""
    path = Path("/sys/devices/system/cpu/cpu0/cpufreq/energy_performance_preference")
    return path.exists() and path.read_text().strip() in ("power", "balance_power")


def lab_names():
    """Lab commands that are in the release, which must know none of them."""
    names = re.findall(r'"(?:cmd|stream)": "(\w+_\w+)"', (ROOT / "src/lab/bindings.ts").read_text())
    files = [TARGET / "release/aakaar-desktop", *(ROOT / "dist/assets").glob("*.js")]
    text = b"".join(file.read_bytes() for file in files)
    return sorted({name for name in names if name.encode() in text})


def family(app):
    """The app's process and its WebKit processes."""
    for entry in Path("/proc").iterdir():
        if entry.name.isdigit():
            try:
                parent = int((entry / "stat").read_text().rsplit(")", 1)[1].split()[1])
                if app.pid in (int(entry.name), parent):
                    yield entry
            except OSError:
                pass  # It has just ended.


def look(app):
    """Megabytes in memory by process (shared pages counted once), megabytes read from disk so
    far, and the files the processes have loaded."""
    memory = {}
    disk = 0
    files = set()
    for process in family(app):
        name = (process / "comm").read_text().strip()
        pss = int(re.search(r"^Pss:\s+(\d+)", (process / "smaps_rollup").read_text(), re.M)[1])
        memory[name] = memory.get(name, 0) + pss * 1024 / MB
        disk += int(re.search(r"^read_bytes: (\d+)", (process / "io").read_text(), re.M)[1])
        files |= set(re.findall(r" (/\S+)$", (process / "maps").read_text(), re.M))
    return memory, disk / MB, files


def forget(files):
    """Drops files from the disk cache. Parts that another program is using stay."""
    for file in filter(os.path.isfile, files):
        handle = os.open(file, os.O_RDONLY)
        os.posix_fadvise(handle, 0, 0, os.POSIX_FADV_DONTNEED)
        os.close(handle)


def start(binary, seconds_open=0):
    """Starts the app. Returns milliseconds to the first paint, then what `look` sees."""
    with tempfile.TemporaryDirectory() as data:
        report = Path(data) / "lab-report.json"
        before = time.time() * 1000
        # WebKit keeps its own data in XDG_DATA_HOME; neither may touch the person's home folder.
        env = {**os.environ, "AAKAAR_DATA_DIR": data, "XDG_DATA_HOME": data}
        app = subprocess.Popen([binary], env=env)
        try:
            while not (report.exists() and report.stat().st_size):
                if app.poll() is not None or time.time() * 1000 - before > 30_000:
                    sys.exit("the app did not report its first paint")
                time.sleep(0.02)
            time.sleep(seconds_open)
            return json.loads(report.read_text())["first_paint"] - before, *look(app)
        finally:
            app.terminate()
            app.wait()


def main():
    if "--sizes" not in sys.argv:
        # The same app, plus an observer that reports when the first paint happened.
        config = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text())
        window = {**config["app"]["windows"][0], "url": "index.html?baseline"}
        patch = json.dumps({"app": {"windows": [window]}})
        build(LAB_TARGET, "--no-bundle", "--config", LAB_CONFIG, "--config", patch)
    build(TARGET, "--bundles", "deb")  # Last, so that `dist` holds the production page.
    binary = (TARGET / "release/aakaar-desktop").stat().st_size
    installer = max((TARGET / "release/bundle/deb").glob("*.deb"), key=os.path.getmtime).stat().st_size
    initial, lazy = javascript()
    # The binary has no budget of its own; it must at least fit the installer's.
    rows = [("Release binary", binary / MB, 30, "MB"), ("Installer (deb)", installer / MB, 30, "MB"),
            ("Initial JavaScript, gzipped", initial / 1000, 300, "KB")]
    over = [name for name, value, budget, _ in rows if value > budget]
    rows.append(("Lazy JavaScript, gzipped", lazy / 1000, None, "KB"))

    if "--sizes" not in sys.argv:
        app = LAB_TARGET / "release/aakaar-desktop"
        _, memory, _, files = start(app, seconds_open=10)
        warm = [start(app)[0] for _ in range(STARTS)]
        cold, disk = [], []
        for _ in range(STARTS):
            forget(files)
            milliseconds, _, read, _ = start(app)
            cold.append(milliseconds)
            disk.append(read)
        rows += [("First paint, cold", statistics.median(cold), 1000, "ms"),
                 ("First paint, warm", statistics.median(warm), 400, "ms"),
                 ("Memory after 10 s idle", sum(memory.values()), 350, "MB")]

    print("\n| Metric | Measured | Budget | |\n|---|---|---|---|")
    for name, value, budget, unit in rows:
        verdict = "" if budget is None else "over" if value > budget else "ok"
        print(f"| {name} | {value:.{0 if value >= 100 else 1}f} {unit} | {f'{budget} {unit}' if budget else '–'} | {verdict} |")
    if "--sizes" not in sys.argv:
        print(f"\nCold: {[round(t) for t in cold]} ms, reading {[round(d) for d in disk]} MB from disk")
        print(f"Warm: {[round(t) for t in warm]} ms")
        print("Memory: " + ", ".join(f"{name} {size:.0f} MB" for name, size in memory.items()))
        if saving_power():
            print("This computer is saving power: do not compare these times with other runs.")
    if names := lab_names():
        sys.exit(f"lab commands in the release: {', '.join(names)}")
    if over:
        sys.exit(f"over budget: {', '.join(over)}")


main()
