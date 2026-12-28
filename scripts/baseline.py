#!/usr/bin/env python3
"""What the app costs, against the budgets in Architecture section 15: sizes, start, memory, typing,
finder, search, Git and the terminal, on a project of 50,000 files.

    python3 scripts/baseline.py            build, then measure everything (needs a display)
    python3 scripts/baseline.py --sizes    build and check the sizes only
    python3 scripts/baseline.py --no-build use the builds from last time

Do not touch the windows it opens: a click or a key spoils the typing. The project, the builds and
the raw results are in `target/baseline`. Exits with 1 if a size is over its budget, or if the
release contains lab commands. Times and memory are reported, not enforced.
Linux only for now.
"""
import gzip, json, os, re, shutil, sqlite3, statistics, subprocess, sys, tempfile, time
from pathlib import Path
from urllib.parse import urlencode

sys.dont_write_bytecode = True  # No cache folder beside the scripts.
import fixture

ROOT = Path(__file__).resolve().parent.parent
TARGET = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "target")).resolve()
LAB_TARGET = TARGET / "lab"  # Its own folder, so the production build stays as it is.
LAB_CONFIG = "src-tauri/tauri.lab.conf.json"  # Turns the lab on in the core and in the UI.
STARTS = 5
WORK = TARGET / "baseline"  # On the disk, unlike `/tmp`, which is memory on many computers.
PROJECT = WORK / "project"
TEXT = WORK / "text.txt"  # What the terminal prints.
TEXT_MB = 50
MB = 1_000_000


def build(target, *args):
    if "--no-build" in sys.argv:
        return
    env = {**os.environ, "CARGO_TARGET_DIR": str(target)}
    subprocess.run(["npx", "tauri", "build", *args], cwd=ROOT, env=env, check=True)


def lab_build(name, query):
    """The release app with the lab, opening on this page."""
    config = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text())
    window = {**config["app"]["windows"][0], "url": f"index.html?{urlencode(query)}"}
    patch = json.dumps({"app": {"windows": [window]}})
    build(LAB_TARGET, "--no-bundle", "--config", LAB_CONFIG, "--config", patch)
    if "--no-build" not in sys.argv:
        shutil.copy(LAB_TARGET / "release/aakaar-desktop", WORK / name)
    return WORK / name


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
    """Megabytes in memory by process, megabytes read from disk so far, and the files the processes
    have loaded. Memory that is shared is divided between all programs that use it, so the app
    seems up to 45 MB larger when few others with the same graphics driver are open."""
    memory = {}
    disk = 0
    files = set()
    for process in family(app):
        name = "app" if process.name == str(app.pid) else (process / "comm").read_text().strip()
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


def launch(binary, data):
    """Starts the app with nothing of the person's: no home folder, no shell, no saved state."""
    # Only the cache is kept between starts, as on a real computer: it has the graphics shaders.
    env = {**os.environ, "HOME": data, "AAKAAR_DATA_DIR": data, "SHELL": "/bin/sh",
           "XDG_DATA_HOME": data, "XDG_CONFIG_HOME": data, "XDG_CACHE_HOME": str(WORK / "cache")}
    return subprocess.Popen([binary], env=env)


def reports(app, data, seconds):
    """Yields what the lab in the window reports, until the window has been quiet for so long."""
    file, last = Path(data) / "lab-report.json", None
    end = time.time() + seconds
    while time.time() < end:
        if app.poll() is not None:
            sys.exit("the app ended by itself")
        text = file.read_text() if file.exists() else ""
        if text != last:
            try:
                report = json.loads(text)
            except ValueError:
                continue  # It is being written.
            last, end = text, time.time() + seconds
            yield report
        time.sleep(0.02)
    sys.exit("the window did not report")


def start(binary, seconds_open=0, state=None):
    """Starts the app. Returns milliseconds to the first paint, then what `look` sees."""
    with tempfile.TemporaryDirectory() as data:
        if state:
            shutil.copy(state, Path(data) / "app.db")
        before = time.time() * 1000
        app = launch(binary, data)
        try:
            report = next(reports(app, data, 30))
            time.sleep(seconds_open)
            return report["first_paint"] - before, *look(app)
        finally:
            app.terminate()
            app.wait()


def project_was_open(binary):
    """The saved state of an app that was closed with the project, a file and a terminal open."""
    file = min(str(path.relative_to(PROJECT)) for path in PROJECT.glob("packages/*/src/*/*/*.tsx"))
    state = {"tabs": [file], "active": file, "layout": {"dockOpen": True}}
    with tempfile.TemporaryDirectory() as data:
        app = launch(binary, data)  # Makes the tables.
        next(reports(app, data, 30))
        app.terminate()
        app.wait()
        db = sqlite3.connect(Path(data) / "app.db")
        with db:
            db.execute("INSERT INTO projects (id, name, path, opened_at) VALUES (1, 'project', ?, CURRENT_TIMESTAMP)",
                       [str(PROJECT)])
            db.execute("INSERT INTO settings VALUES ('project', ?)", [json.dumps(str(PROJECT))])
            db.executemany("INSERT INTO project_state VALUES (1, ?, ?)",
                           [(key, json.dumps(value)) for key, value in state.items()])
        db.close()  # Everything is in the one file after this.
        return shutil.copy(Path(data) / "app.db", WORK / "app.db")


def in_the_window(binary, last):
    """Runs the lab's script in this build. Returns what it reports, once it has reported `last`."""
    result = {}
    for file in PROJECT.glob("large-*.ts"):
        file.unlink()  # From the last time.
    with tempfile.TemporaryDirectory() as data:
        app = launch(binary, data)
        try:
            for report in reports(app, data, 120):
                if "error" in report:
                    sys.exit(f"the measurement in the window failed: {report['error']}")
                if not result:
                    result["memory_mb"] = sum(look(app)[0].values())
                result |= report
                if last in report:
                    return result
        finally:
            app.terminate()
            app.wait()


def in_the_core():
    """Runs the core's own measurements. The first time, they make the project a Git repository."""
    command = ["cargo", "run", "--release", "--locked", "-p", "aakaar-core", "--example", "bench", "--", str(PROJECT)]
    env = {**os.environ, "CARGO_TARGET_DIR": str(TARGET)}
    return json.loads(subprocess.run(command, cwd=ROOT, env=env, check=True, stdout=subprocess.PIPE).stdout)


def main():
    everything = "--sizes" not in sys.argv
    if everything:
        WORK.mkdir(parents=True, exist_ok=True)
        if not PROJECT.exists():
            fixture.write(PROJECT, 50_000)
        if not TEXT.exists():
            line = "".join(f"{n:07} the quick brown fox jumps over the lazy dog, again and again\n" for n in range(10_000))
            TEXT.write_text(line * (TEXT_MB * MB // len(line)))
        # The same app, plus an observer that reports when the first paint happened.
        normal = lab_build("start", {"baseline": 1})
        script = {"lab": "app", "project": PROJECT}
        typing_app = lab_build("typing", {**script, "type": 1, "search": 1})
        panels_app = lab_build("panels", {**script, "tree": "src/many", "terminal": TEXT})
    build(TARGET, "--bundles", "deb")  # Last, so that `dist` holds the production page.
    binary = (TARGET / "release/aakaar-desktop").stat().st_size
    installer = max((TARGET / "release/bundle/deb").glob("*.deb"), key=os.path.getmtime).stat().st_size
    initial, lazy = javascript()
    # The binary has no budget of its own; it must at least fit the installer's.
    rows = [("Release binary", binary / MB, 30, "MB"), ("Installer (deb)", installer / MB, 30, "MB"),
            ("Initial JavaScript, gzipped", initial / 1000, 300, "KB")]
    over = [name for name, value, budget, _ in rows if value > budget]
    rows.append(("Lazy JavaScript, gzipped", lazy / 1000, None, "KB"))

    if everything:
        core = in_the_core()  # Before the windows, which show its repository.
        _, empty, _, files = start(normal, seconds_open=10)
        warm = [start(normal)[0] for _ in range(STARTS)]
        cold, disk = [], []
        for _ in range(STARTS):
            forget(files)
            milliseconds, _, read, _ = start(normal)
            cold.append(milliseconds)
            disk.append(read)
        state = project_was_open(normal)
        opened = []
        for _ in range(3):
            # As if a file was changed since the last time: Git's state is then read twice.
            (PROJECT / "package.json").touch()
            opened.append(start(normal, 12, state)[1])
        opened.sort(key=lambda memory: sum(memory.values()))
        full = opened[1]
        if "sh" not in full:
            sys.exit("the project with its terminal did not open")
        window = {**in_the_window(panels_app, "cats"), **in_the_window(typing_app, "searching")}
        raw = {"cold": cold, "warm": warm, "disk": disk, "empty": empty, "opened": opened, "window": window, "core": core}
        (WORK / "results.json").write_text(json.dumps(raw, indent=1))

        # Two files, each soon after opening and again when it has been parsed up to there.
        typing = [file[when]["key_ms"] for file in window["typing"] for when in ("soon", "later")]
        searching = window["searching"]["key_ms"]
        search, git, echo = core["search"], core["git"], window["echo_ms"]
        rows += [
            ("First paint, cold", statistics.median(cold), 1000, "ms"),
            ("First paint, warm", statistics.median(warm), 400, "ms"),
            ("Memory after 10 s idle", sum(empty.values()), 350, "MB"),
            ("Memory, project with editor and terminal", sum(full.values()), 450, "MB"),
            ("Memory, two files of 50,000 lines open", window["memory_mb"], None, "MB"),
            ("Typing in 50,000 lines, median key", statistics.median(run["median"] for run in typing), 25, "ms"),
            ("Typing in 50,000 lines, worst key", max(run["worst"] for run in typing), 60, "ms"),
            ("Typing while searching, median key", searching["median"], 25, "ms"),
            ("Typing while searching, worst key", searching["worst"], 60, "ms"),
            ("File finder", max(core["find_ms"], core["find_one_letter_ms"]), 50, "ms"),
            ("Search, first results", max(kind["first_ms"] for kind in search.values()), 100, "ms"),
            ("Search, everything", max(kind["all_ms"] for kind in search.values()), None, "ms"),
            ("Opening the project, until it is watched", core["watching_ms"], None, "ms"),
            ("Git status, first look", git["first_ms"]["median"], None, "ms"),
            ("Git status, after a file changed", git["after_change_ms"]["median"], None, "ms"),
            ("Scrolling 5,000 files, worst frame", window["tree"]["slow"]["worst"], None, "ms"),
            ("Terminal, median key", echo["median"], None, "ms"),
            ("Terminal, worst key", echo["worst"], None, "ms"),
            (f"Terminal, printing {TEXT_MB} MB", statistics.median(cat["s"] for cat in window["cats"]) * 1000, None, "ms"),
        ]

    print("\n| Metric | Measured | Budget | |\n|---|---|---|---|")
    for name, value, budget, unit in rows:
        verdict = "" if budget is None else "over" if value > budget else "ok"
        print(f"| {name} | {value:.{0 if value >= 100 else 1}f} {unit} | {f'{budget} {unit}' if budget else '–'} | {verdict} |")
    if everything:
        print(f"\nCold: {[round(t) for t in cold]} ms, reading {[round(d) for d in disk]} MB from disk")
        print(f"Warm: {[round(t) for t in warm]} ms")
        for name, memory in (("empty", empty), ("project", full)):
            print(f"Memory, {name}: " + ", ".join(f"{process} {size:.0f} MB" for process, size in memory.items()))
        print(f"Memory, project, each start: {[round(sum(memory.values())) for memory in opened]} MB")
        print(f"Typing, median / worst: {', '.join(f'{run['median']:.0f} / {run['worst']:.0f}' for run in typing)} ms")
        if saving_power():
            print("This computer is saving power: do not compare these times with other runs.")
    if names := lab_names():
        sys.exit(f"lab commands in the release: {', '.join(names)}")
    if over:
        sys.exit(f"over budget: {', '.join(over)}")


main()
