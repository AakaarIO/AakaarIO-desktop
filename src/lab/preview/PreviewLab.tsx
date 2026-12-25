import { useEffect, useRef, useState } from "react";
import { core } from "../../core";

/** Spike P0-4. Open with `?lab=preview&port=<dev server port>`. */
export function PreviewLab() {
  const frame = useRef<HTMLIFrameElement>(null);
  const [origin, setOrigin] = useState<string | null>(null);
  const [log, setLog] = useState<string[]>([]);

  useEffect(() => {
    let current = true;
    const add = (line: string) => current && setLog((log) => [...log.slice(-40), line]);
    const upstream = Number(new URLSearchParams(location.search).get("port"));
    core.call({ cmd: "preview_start", upstream }).then(
      ({ port }) => current && setOrigin(`http://127.0.0.1:${port}`),
      (error) => add(`preview_start failed: ${error}`),
    );
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // Only this frame, on the proxy's origin, is the preview. Its data is untrusted text.
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      setLog((log) => [...log.slice(-40), JSON.stringify(event.data)]);
    };
    addEventListener("message", onMessage);
    return () => removeEventListener("message", onMessage);
  }, [origin]);

  return (
    <main className="grid h-screen grid-cols-2">
      {origin && (
        <iframe
          ref={frame}
          title="Preview"
          src={origin}
          sandbox="allow-scripts allow-forms allow-same-origin"
          className="h-full w-full border-r border-line bg-white"
        />
      )}
      <pre className="overflow-auto p-4 font-mono text-[12px] whitespace-pre-wrap">
        {[`app origin: ${location.origin}`, `preview: ${origin ?? "…"}`, ...log].join("\n")}
      </pre>
    </main>
  );
}
