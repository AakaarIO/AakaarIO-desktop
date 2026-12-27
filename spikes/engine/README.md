# Engine spike (card P0-8)

Throwaway code that tests DeepSeek Harness (`dsh`) as our agent engine. Results and verdict:
[SPIKES.md](../../docs/SPIKES.md), section "Engine". Linux only; needs `bwrap`, `nft`, `openssl`.

No model key is needed. A stand-in model returns the tool calls that a plan asks for.

```sh
work=$(mktemp -d); mkdir -p $work/engine $work/node
cp package*.json $work/engine && (cd $work/engine && npm ci)     # the engine, exact versions
# Unpack a Node 26 release from nodejs.org into $work/node.
cargo build && cp target/debug/engine-spike $work/
./run.sh $work aakaar tools first-run        # work folder, profile, plan, name of the run
less $work/run/first-run/log/client.jsonl    # everything the client saw
```

| File | What it is |
|---|---|
| `src/client.rs`, `mcp.rs`, `proxy.rs`, `model.rs` | ACP client, host tool, logging proxy, stand-in model |
| `run.sh` | One run in its own file system and network |
| `capture.py` | Answers every connection, so the log shows what the engine tried to send |
| `profiles/` | `aakaar` is hardened; `adapters` tries every model route; `quiet` is the shipped profile with uploads off; `telemetry-off` turns off only telemetry |
| `plans/` | The prompts of each test |
| `trace.mjs` | Lists the files the engine loads: `ENGINE_NODE_OPTIONS=--import=/host/trace.mjs` |

The engine never sees this folder or your home folder, and no packet leaves the machine.
