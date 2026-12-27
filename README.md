# AakaarIO Desktop

AakaarIO Desktop turns a plain-English idea into a live web app, on your own machine.
You build, design, code, ship and maintain a project that lives in a normal folder.
It is a light Tauri 2 window over a headless Rust core; the agent loop runs on the device.
The cloud provides accounts, metered models, hosting and monitoring.
The website and ORION CRM live in a separate repo and are not part of this one.

**Status:** Phase 0, skeleton and spikes. Nothing here is ready for users.

## Build and run

You need Rust and Node (versions in `rust-toolchain.toml` and `package.json`) and the
[Tauri system packages](https://tauri.app/start/prerequisites/). On Debian or Ubuntu:

```sh
sudo apt install build-essential libwebkit2gtk-4.1-dev librsvg2-dev
```

| Command | What it does |
|---|---|
| `npm ci` | Install the UI packages |
| `npm run tauri dev` | Open the app with hot reload |
| `cargo test --workspace` | Run the Rust tests |
| `npm run typecheck && npm test` | Check the UI |
| `npm run bindings` | Regenerate `src/core/bindings.ts` after changing `crates/protocol` |

- `cargo run -p aakaar-cli -- doctor` checks the core without a window.
- `source scripts/cargo-env.sh` turns on `mold` and `sccache` if you have them.
- `AAKAAR_DATA_DIR` moves the app-data folder, which keeps experiments away from real data.

## Documents

- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap](docs/ROADMAP.md)
- [Current task cards: Phase 0](docs/tasks/phase-0.md)
- [Rules for contributors and agents](AGENTS.md)
