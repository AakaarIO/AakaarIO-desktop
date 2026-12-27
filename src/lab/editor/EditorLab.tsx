import { hasIdleCallback } from "./idle"; // First, see `idle.ts`.
import { EditorView } from "codemirror";
import { useEffect, useRef, useState } from "react";
import { lab } from "../client";
import { sleep } from "../terminal/measure";
import { compareTyping, measureLargeFile, sampleCode } from "./largeFiles";
import { mount, setups } from "./mount";
import { showLanguageServer } from "./languageServer";
import { showMerge } from "./merge";

/**
 * Spike P0-5. `?lab=editor` shows a change to accept or reject. `&root=<folder>` adds a file
 * checked by a language server. `&measure=1` first times large files, then tries both
 * screens. `&compare=1` times typing with parts of the editor left out. Both leave the
 * results in `lab-report.json` in the data folder. `&keys=1` opens an empty editor and
 * leaves its text there after every change, to test a real keyboard.
 */
export function EditorLab() {
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const [log, setLog] = useState<string[]>([]);

  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const root = query.get("root");
    const measure = query.has("measure");
    const compare = query.has("compare");
    const closers: (() => void)[] = [];
    // Strict mode mounts twice; do the work once, on the mount that stays.
    const timer = setTimeout(async () => {
      const results: object[] = [];
      const add = (result: object) => {
        results.push(result);
        setLog((log) => [...log, JSON.stringify(result)]);
      };
      const violations = new Set<string>();
      document.addEventListener("securitypolicyviolation", (event) => {
        violations.add(`${event.effectiveDirective} ${event.blockedURI}`);
      });
      try {
        if (measure) {
          await sleep(1000);
          const files = {
            "50,000 lines": sampleCode({ lines: 50_000 }),
            "5 MB": sampleCode({ characters: 5_000_000 }),
            "5 MB on one line": sampleCode({ characters: 5_000_000 }).replaceAll("\n", " "),
          };
          for (const [name, text] of Object.entries(files)) {
            add({ file: name, ...(await measureLargeFile(left.current!, text)) });
          }
        }
        if (compare) await compareTyping(left.current!, add);
        const merge = showMerge(left.current!);
        closers.push(merge.close);
        if (measure) add(await merge.tryButtons());
        if (root) {
          const server = await showLanguageServer(right.current!, root);
          closers.push(server.close);
          if (measure) add(await server.tryIt());
        } else if (query.has("keys")) {
          let last: Promise<unknown> = Promise.resolve();
          const save = (text: string) =>
            (last = last.then(() => lab.call({ cmd: "lab_report", text })));
          const listener = EditorView.updateListener.of(({ state, docChanged }) => {
            if (docChanged) void save(state.doc.toString());
          });
          const editor = mount(right.current!, "", [setups.full, listener]);
          editor.view.focus();
          closers.push(editor.close);
        } else {
          closers.push(mount(right.current!, sampleCode({ lines: 200 })).close);
        }
      } catch (error) {
        add({ failed: String(error) });
      }
      if (measure || compare) {
        add({ has_idle_callback: hasIdleCallback, csp_blocked: [...violations] });
        await lab.call({ cmd: "lab_report", text: JSON.stringify(results) });
      }
    }, 100);
    return () => {
      clearTimeout(timer);
      for (const close of closers) close();
    };
  }, []);

  return (
    <main className="grid h-screen grid-cols-2 grid-rows-[1fr_auto]">
      <div ref={left} className="min-h-0 min-w-0 overflow-hidden" />
      <div ref={right} className="min-h-0 min-w-0 overflow-hidden border-l border-line" />
      {log.length > 0 && (
        <pre className="col-span-2 border-t border-line p-3 font-mono text-[11px] whitespace-pre-wrap">
          {log.join("\n")}
        </pre>
      )}
    </main>
  );
}
