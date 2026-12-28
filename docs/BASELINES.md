# Baselines

**Links:** ← [Architecture, section 15](ARCHITECTURE.md) · [Phase 1 task cards](tasks/phase-1.md) · [Spike notes](SPIKES.md) (the Phase 0 numbers)

What the app costs, measured in release builds with the lab on. One machine: Linux 7.3.8 (niri,
Wayland), WebKitGTK 2.54.4, 12 cores, 11 GB RAM, Intel and NVIDIA graphics. macOS and Windows were
not measured. 1 MB is 1,000,000 bytes.

`python3 scripts/baseline.py` builds the app and prints the table. It makes a project of 50,000 files
in `target/baseline` and drives the app's own window, so leave the computer alone meanwhile. CI runs
it in the `budgets` job: sizes over budget fail it, times and memory are only recorded, because its
computer has no graphics card.

## Phase 1 beside Phase 0 (P1-10)

| Metric | Phase 0, 2026-12-26 | Phase 1, 2026-12-28 | Budget | |
|---|---|---|---|---|
| Release binary | 8.0 MB | 12.8 MB | 30 MB (the installer's) | ok |
| Installer (deb) | 3.6 MB | 5.9 MB | 30 MB | ok |
| Initial JavaScript, gzipped | 46.5 KB | 70.9 KB | 300 KB | ok |
| Lazy JavaScript, gzipped | – | 341 KB | – | |
| First paint, cold | 545–660 ms | 553–643 ms | 1,000 ms | ok |
| First paint, warm | 309–365 ms | 361–393 ms | 400 ms | ok, barely |
| Memory, empty window after 10 s | 285–319 MB | 317–330 MB | 350 MB | ok |
| Memory, 50,000 files, editor and terminal | 379 MB, terminal only | 426–440 MB | 450 MB | ok, barely |
| Memory, two files of 50,000 lines open | – | 598–644 MB | – | |
| Typing in 50,000 lines, median key | 21–23 ms | 10–12 ms | 25 ms, later 16 | ok |
| Typing in 50,000 lines, worst key | 59 ms | 40–46 ms | 60 ms | ok |
| Typing while searching, median and worst | – | 11–13 and 19–24 ms | 25 and 60 ms | ok |
| File finder | – | 1–2 ms | 50 ms | ok |
| Search, first results | – | 31–35 ms | 100 ms | ok |
| Opening the project, until it is watched | – | 0.3–1.3 s | – | |
| Git status, first look | – | 0.22–0.24 s | – | |
| Git status after a file changed | – | 0.32–0.34 s | – | |
| Scrolling a folder of 5,000 files, worst frame | – | 14–15 ms | – | |
| Terminal, median and worst key | – | 2–4 and 5–6 ms | – | |
| Terminal, printing 50 MB | – | 0.9–1.1 s, about 60 fps | – | |

Four complete runs, one of them from a clean checkout, in the balanced power mode. Start times are
medians of five starts. The memory with the project is from five starts after
the app was changed, three of them in the last run.

- **The warm start is close to its budget.** Four of the 20 single starts took more than 400 ms, 427
  at most.
- **The project's memory is near its limit, and was over it.** If a file had changed since the last
  start, the core looked at Git twice, on two threads, and each kept about 30 MB: 422–467 MB in five
  such starts. All looks are on one thread now. The script changes a file before each start, so that
  it measures this case.
- **The worst key is the first one** after a large file is opened, with up to 46 ms. All the others
  took 26 ms at most.
- "Search, first results" is the slowest of three searches: for a word that is nowhere, so that
  every file is read. A word that is found shows after 1–20 ms.
- "After a file changed" includes the 100 ms in which the watcher collects changes.
- Every file had been read before, so finder, search and Git show the processor, not the disk.

## Memory: where it goes (P1-9)

**Answer:** nothing worth keeping. WebKit alone needs about 236 MB before it shows anything of
ours, and no setting that is safe to change gives any of it back.

The numbers are PSS: memory that several processes share is divided between them, so they can be
added up. Each start had an empty home folder and was measured 10 s after launch, 12 s with a
project.

**The total depends on what else is running.** Other programs that use the same graphics driver
take over part of its cost. With several of them open the start screen took 266–276 MB; an hour
later, with fewer, the same build took 311–330 MB, and only the shared libraries differed. The
higher numbers are the ones to compare with a budget. The attempts below were each compared with
starts made minutes before and after, so they are not affected.

### By process

| MB | A blank page | Start screen | Small project | 50,000 files |
|---|---|---|---|---|
| App: window and core | 86 | 97 | 96 | 136 |
| WebKit's page process | 116 | 144 | 177 | 190 |
| WebKit's network process | 34 | 33 | 33 | 33 |
| The shell in the terminal | – | – | 1.5 | 1.4 |
| **Total** | **236** | **274** | **308** | **361** |
| Lowest and highest total | 235–238 | 266–276 | 304–311 | 359–362 |
| Starts | 3 | 12 | 2 | 4 |
| Total with fewer other programs open | – | **311–330** | – | **386–434** |

"A blank page" is the same window showing a plain text file, with no script of ours. "Small project"
and "50,000 files" have one small file open in the editor and one terminal. The large one is
`scripts/fixture.py` as a Git repository, so its tree, watcher, search list and Git status are live.

What each process holds with the 50,000 files open:

| MB | App | Page | Network |
|---|---|---|---|
| Its own data | 80 | 87 | 14 |
| WebKit's code | 16 | 74 | 11 |
| Other system libraries | 17 | 16 | 6 |
| Graphics driver | 9 | 9 | – |
| Our program, with the page and fonts inside it | 10 | – | – |
| Compiled JavaScript | 2 | 4 | 2 |
| Fonts from the system | 0.7 | 0.4 | – |

- **Our start screen costs about 38 MB**, the editor and a terminal another 34 MB.
- **A large project costs about 50 MB more**, most of it in the app process, which holds the list of
  files, the watches and what Git reports.

### What was tried

Each alone, in MB, compared with the median of the starts without it in the same series. Those
starts differ by up to 10 MB among themselves, so a smaller difference means nothing.

| Attempt | Start screen | 50,000 files | Kept |
|---|---|---|---|
| WebKit's cache model for a document viewer | 0 | | no |
| No page cache (going back to earlier pages) | +2 | | no |
| No audio, video, camera or WebRTC | +3 | | no |
| No databases or local storage | +4 | | no |
| No DNS lookups ahead of time | +2 | | no |
| All five together | +2 | +3 | no |
| No WebGL | +3 | | no |
| Fewer memory pools (`MALLOC_ARENA_MAX=2`) | +6 | | no |
| Memory returned earlier (`MALLOC_TRIM_THRESHOLD_`) | +2 | | no |
| JavaScript told the computer has 2 GB | +9 | | no |
| Drawing on the processor | −4 | | no |
| No accelerated compositing | +1 | | no |
| No DMA-BUF renderer | −38 | +17 | no: costs memory once a project is open, and the terminal draws one picture late |
| Mesa's graphics driver only | −21 | −19 | no: see below |

- One start per attempt on the start screen, three with the project. The first five and WebGL were
  switched off right after the window was created; the rest are set before the app starts.
- **The one real saving is not ours to take.** This laptop has two graphics cards, and WebKit loads
  the drivers of both. Allowing only Mesa's leaves out NVIDIA's, which on a computer with only an
  NVIDIA card would probably mean drawing without a graphics card. A computer without NVIDIA's
  driver should not pay for it in the first place; that was not measured.
- **Fonts** cannot save 10 MB: all fonts in memory are about 1 MB, and ours take 0.15 MB in
  the program.
- **Loading later** has little left to give. The editor, the terminal and the languages already load
  on demand, and everything our start screen adds is 38 MB, React and the styles included.

### Recommendation for the budgets

- **Empty window: keep 350 MB.** Measured 266–330 MB here and 285–319 MB in Phase 0. The rest is
  room for other graphics drivers and WebKit versions, which we do not control. On a virtual display,
  where nothing shares the driver, the start screen took 342 MB once and 375 MB once, and 379 MB
  with software rendering in Phase 0, so CI's number does not say much about this budget.
- **Project with editor and terminal: keep 450 MB.** Measured 426–440 MB with 50,000 files after
  the change to Git described above, 422–467 MB before it. This does not cover a very large file:
  with files of 50,000 lines open the app takes 500–650 MB. I suggest saying in section 15 that the
  budget means files of ordinary size.
- **With an agent session: 700 MB still fits.** 440 MB and one engine process of 194–228 MB make
  about 635–670 MB.
