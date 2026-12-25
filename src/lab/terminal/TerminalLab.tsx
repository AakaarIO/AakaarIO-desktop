import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import { core } from "../../core";
import { percentile, sleep, watchFrames } from "./measure";

/**
 * Spike P0-6. `?lab=terminal` is a plain shell; adding `&file=<large text file>` runs the
 * measurements and leaves the results next to that file.
 */
export function TerminalLab() {
  const host = useRef<HTMLDivElement>(null);
  const [log, setLog] = useState<string[]>([]);

  useEffect(() => {
    const file = new URLSearchParams(location.search).get("file");
    const session = open(host.current!, 16, "webgl");
    if (!file) return session.close;
    // Strict mode mounts twice; measure once, on the mount that stays.
    const timer = setTimeout(async () => {
      session.close();
      await measure(host.current!, file, (line) => setLog((log) => [...log, line]));
    }, 500);
    return () => {
      clearTimeout(timer);
      session.close();
    };
  }, []);

  return (
    <main className="grid h-screen grid-rows-[1fr_auto]">
      <div ref={host} className="min-h-0 overflow-hidden" />
      {log.length > 0 && (
        <pre className="border-t border-line p-3 font-mono text-[11px] whitespace-pre-wrap">
          {log.join("\n")}
        </pre>
      )}
    </main>
  );
}

function open(host: HTMLElement, frame_ms: number, renderer: "webgl" | "dom") {
  const term = new Terminal({ fontFamily: "Geist Mono Variable", fontSize: 13, scrollback: 5000 });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(host);
  if (renderer === "webgl") {
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {
      renderer = "dom";
    }
  }
  fit.fit();

  const stats = { bytes: 0, frames: 0 };
  const decoder = new TextDecoder();
  let tail = "";
  let onDrawn = () => {};
  const stop = core.subscribe(
    { stream: "terminal", cols: term.cols, rows: term.rows, frame_ms },
    (buffer) => {
      const bytes = new Uint8Array(buffer);
      stats.bytes += bytes.length;
      stats.frames += 1;
      term.write(bytes, () => {
        core.call({ cmd: "terminal_ack", bytes: bytes.length }).catch(() => {});
        tail = (tail + decoder.decode(bytes.subarray(-4096))).slice(-8192);
        onDrawn();
      });
    },
  );
  const type = (data: string) => core.call({ cmd: "terminal_input", data });
  term.onData((data) => void type(data).catch(() => {}));
  term.onResize(({ cols, rows }) => {
    core.call({ cmd: "terminal_resize", cols, rows }).catch(() => {});
  });
  const observer = new ResizeObserver(() => fit.fit());
  observer.observe(host);

  /** Resolves when `test` holds after some output has been drawn. */
  const drawn = (test: () => boolean = () => true) =>
    new Promise<void>((resolve) => {
      onDrawn = () => {
        if (!test()) return;
        onDrawn = () => {};
        resolve();
      };
    });
  return {
    renderer,
    stats,
    type,
    drawn,
    /** The shell prints `__name__`; the command line itself does not contain that text. */
    marker: (name: string) => drawn(() => tail.includes(`__${name}__`)),
    close() {
      observer.disconnect();
      stop();
      term.dispose();
    },
  };
}

const say = (name: string) => `printf '__%s__\\n' ${name}\r`;

async function measure(host: HTMLElement, file: string, log: (line: string) => void) {
  const results: object[] = [];
  const add = (result: object) => {
    results.push(result);
    log(JSON.stringify(result));
  };
  const violations = new Set<string>();
  document.addEventListener("securitypolicyviolation", (event) => {
    violations.add(`${event.effectiveDirective} ${event.blockedURI}`);
  });

  for (const [frame_ms, wanted] of [[16, "webgl"], [4, "webgl"], [33, "webgl"], [16, "dom"]] as const) {
    const shell = open(host, frame_ms, wanted);
    await sleep(1500); // The shell's own start-up.

    // Leading spaces keep these lines out of the user's shell history.
    const echo: number[] = [];
    await shell.type(" ");
    for (let i = 0; i < 15; i++) {
      await sleep(60);
      const start = performance.now();
      const seen = shell.drawn();
      await shell.type("x");
      await seen;
      echo.push(performance.now() - start);
    }
    await shell.type("\x15"); // Clear the line.
    await sleep(200);

    const before = { ...shell.stats };
    let frames = watchFrames();
    let start = performance.now();
    const done = shell.marker("CAT");
    await shell.type(` cat ${file}; ${say("CAT")}`);
    await done;
    const seconds = (performance.now() - start) / 1000;
    const cat = frames();
    const megabytes = (shell.stats.bytes - before.bytes) / 1e6;

    void shell.type(` cat ${file}\r`);
    await sleep(500);
    start = performance.now();
    const stopped = shell.marker("STOP");
    await shell.type("\x03");
    await shell.type(` ${say("STOP")}`);
    await stopped;
    const interrupt_ms = Math.round(performance.now() - start);

    add({
      frame_ms,
      renderer: shell.renderer,
      echo_ms: { median: percentile(echo, 0.5), worst: percentile(echo, 1) },
      cat: { mb: Math.round(megabytes), s: Math.round(seconds * 10) / 10, ...cat },
      messages: shell.stats.frames - before.frames,
      interrupt_ms,
    });
    shell.close();
    await sleep(300);
  }

  for (const frame_ms of [16, 0]) {
    const counter = document.createElement("p");
    host.append(counter);
    const latency: number[] = [];
    let received = 0;
    let messages = 0;
    const frames = watchFrames();
    const stop = core.subscribe({ stream: "lab_events", per_second: 10_000, frame_ms }, (events) => {
      messages += 1;
      received += events.length;
      const last = events[events.length - 1]!;
      latency.push(Date.now() - last.sent_ms);
      counter.textContent = `${last.seq} ${last.text}`;
    });
    await sleep(6000);
    const smooth = frames();
    stop();
    counter.remove();
    add({
      events: frame_ms ? `batched ${frame_ms} ms` : "one by one",
      per_second: Math.round(received / 6),
      messages_per_second: Math.round(messages / 6),
      delay_ms: { median: percentile(latency, 0.5), worst: percentile(latency, 1) },
      ...smooth,
    });
    await sleep(500);
  }
  add({ csp_blocked: [...violations] });

  const shell = open(host, 16, "webgl");
  await sleep(1500);
  await shell.type(` printf '%s\\n' '${JSON.stringify(results)}' > ${file}.json\r`);
}
