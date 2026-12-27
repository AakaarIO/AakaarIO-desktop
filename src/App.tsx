import { useEffect } from "react";
import { core } from "./core";
import { useApp } from "./store";

export function App() {
  const { info, tick, error, connect } = useApp();
  useEffect(() => connect(core), [connect]);

  return (
    <main className="grid min-h-screen place-items-center p-6">
      <section className="w-full max-w-md rounded-[var(--radius-xl)] border border-line bg-surface p-6 shadow-[var(--shadow-card)]">
        <h1 className="text-lg font-medium tracking-tight text-ink-strong">AakaarIO</h1>
        {error && (
          <p role="alert" className="mt-4 text-danger">
            {error}
          </p>
        )}
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 font-mono text-[13px]">
          <Row name="version" value={info?.version} />
          <Row name="system" value={info && `${info.os} ${info.arch}`} />
          <Row name="data dir" value={info?.data_dir} />
          <Row name="tick" value={tick || null} />
        </dl>
      </section>
    </main>
  );
}

function Row({ name, value }: { name: string; value?: string | number | null }) {
  return (
    <>
      <dt className="text-muted">{name}</dt>
      <dd data-testid={name} className="break-all">
        {value ?? "…"}
      </dd>
    </>
  );
}
