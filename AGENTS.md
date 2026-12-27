# Rules for contributors and agents

Read this first, then your task card in [docs/tasks](docs/tasks/). The plan is in
[Architecture](docs/ARCHITECTURE.md), [AI layer](docs/AI-LAYER.md) and
[Roadmap](docs/ROADMAP.md).

## Working

- **Branch:** the one your card names. Open a pull request; do not push to `main`.
- **Commits:** plain messages that start with the card id. No `Co-Authored-By` lines and no
  generated-by footers.
- **Scope:** touch only the paths the card lists.
- **Website repo:** cloned at `../AakaarIO`. Read-only, except in Track C cards.
- **Versions:** look up the current stable release when you install, pin it exactly, commit
  lockfiles. Rust is fixed in `rust-toolchain.toml`.
- **Report:** what changed, commands run and their result, numbers measured, what was not
  verified, questions. "Not run" is never a pass.

## Safety

- Every child process goes through `Sandbox::spawn`.
- Agent and generated code run only in throwaway folders, never in this working tree.
- No secrets in files, commits, logs or reports.
- No GPL code. Zed is for reading, not copying.
- No licence file until the owner decides (Architecture, O2).
