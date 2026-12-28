import { FolderOpen } from "lucide-react";
import { run } from "../action";
import { openProject } from "../project";
import { fail, useApp } from "../store";
import { Key } from "./ActionButton";
import { openFolder, openPalette } from "./actions";

export function Welcome() {
  const info = useApp((state) => state.info);
  const recent = useApp((state) => state.recent);
  return (
    <main className="mx-auto flex h-full max-w-lg flex-col justify-center gap-8 p-6">
      <h1 className="text-2xl font-medium tracking-tight text-ink-strong">AakaarIO</h1>
      <div className="flex flex-col items-start gap-3">
        <button
          type="button"
          autoFocus
          onClick={() => run(openFolder)}
          className="flex items-center gap-2 rounded-[var(--radius-md)] bg-accent px-4 py-2 font-medium text-accent-ink"
        >
          <FolderOpen size={16} />
          {openFolder.title}
        </button>
        <p className="flex items-center gap-2 text-[13px] text-muted">
          <Key>{openFolder.key!}</Key> opens a folder, <Key>{openPalette.key!}</Key> shows every
          command
        </p>
      </div>
      {recent.length > 0 && (
        <section className="min-h-0">
          <h2 className="mb-2 text-[13px] text-muted">Recent projects</h2>
          <ul className="-mx-2 max-h-72 overflow-y-auto p-1">
            {recent.map(({ name, root, missing }) => (
              <li key={root}>
                <button
                  type="button"
                  onClick={() => openProject(root).catch(fail)}
                  className="flex w-full items-baseline gap-3 rounded-[var(--radius-md)] px-2 py-1.5 text-left hover:bg-line"
                >
                  <span className={`shrink-0 ${missing ? "text-muted line-through" : ""}`}>
                    {name}
                  </span>
                  <span className="truncate font-mono text-[12px] text-muted">
                    {missing ? `not found: ${root}` : root}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {info && (
        <p className="font-mono text-[12px] break-all text-muted">
          <span data-testid="version">{info.version}</span> · {info.os} {info.arch} · data in{" "}
          <span data-testid="data dir">{info.data_dir}</span>
        </p>
      )}
    </main>
  );
}
