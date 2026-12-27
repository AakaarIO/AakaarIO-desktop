import { useEffect, useRef, useState } from "react";
import { lab } from "../client";
import { showLanguageServer } from "./languageServer";

let started = false;

/**
 * Spike P0-5, kept until Phase 2: `?lab=lsp&root=<folder>` shows a file checked by a language
 * server. `&measure=1` also times it and leaves the result in `lab-report.json`.
 */
export function LanguageServerLab() {
  const host = useRef<HTMLDivElement>(null);
  const [log, setLog] = useState("");
  useEffect(() => {
    if (started) return;
    started = true;
    const query = new URLSearchParams(location.search);
    const run = async () => {
      const server = await showLanguageServer(host.current!, query.get("root")!);
      if (!query.has("measure")) return;
      const text = JSON.stringify(await server.tryIt());
      setLog(text);
      await lab.call({ cmd: "lab_report", text });
    };
    run().catch((error) => setLog(String(error)));
  }, []);
  return (
    <main className="flex h-full flex-col">
      <div ref={host} className="min-h-0 flex-1" />
      <pre className="p-3 font-mono text-[11px] whitespace-pre-wrap">{log}</pre>
    </main>
  );
}
