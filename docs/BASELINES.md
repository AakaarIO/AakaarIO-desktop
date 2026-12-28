# Baselines

**Links:** ← [Architecture, section 15](ARCHITECTURE.md) · [Phase 1 task cards](tasks/phase-1.md) · [Spike notes](SPIKES.md) (the Phase 0 numbers)

What the app costs, measured in release builds with the lab on. One machine: Linux 7.3.8 (niri,
Wayland), WebKitGTK 2.54.4, 12 cores, 11 GB RAM, Intel and NVIDIA graphics. macOS and Windows were
not measured. 1 MB is 1,000,000 bytes.

## Memory: where it goes (P1-9)

**Answer:** nothing worth keeping. WebKit alone needs about 236 MB before it shows anything of
ours, and no setting that is safe to change gives any of it back.

The numbers are PSS: memory that several processes share is divided between them, so they can be
added up. Each start had an empty home folder and was measured 10 s after launch, 12 s with a
project.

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
  NVIDIA card would probably mean drawing without a graphics card. A computer without NVIDIA's driver should
  not pay for it in the first place; that was not measured.
- **Fonts** cannot save 10 MB: all fonts in memory are about 1 MB, and ours take 0.15 MB in
  the program.
- **Loading later** has little left to give. The editor, the terminal and the languages already load
  on demand, and everything our start screen adds is 38 MB, React and the styles included.

### Recommendation for the budgets

- **Empty window: keep 350 MB.** Measured 266–276 MB here and 285–319 MB in Phase 0. The rest is
  room for other graphics drivers and WebKit versions, which we do not control. It holds for a real
  screen with a graphics card: on a virtual display on this laptop the start screen took 342 MB once
  and 375 MB once, and 379 MB with software rendering in Phase 0.
- **Project with editor and terminal: keep 450 MB.** Measured 359–362 MB with 50,000 files. This
  does not cover a very large file: with one of 50,000 lines open the app has peaked at 505–630 MB
  (P1-8). I suggest saying in section 15 that the budget means files of ordinary size.
- **With an agent session: 700 MB still fits.** 361 MB and one engine process of 194–228 MB make
  about 555–590 MB.
