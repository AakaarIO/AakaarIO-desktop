import { useApp } from "../store";

/** For someone who reports a problem. */
export function AppInfo() {
  const info = useApp((state) => state.info);
  if (!info) return null;
  return (
    <p className="font-mono text-[12px] break-all text-muted">
      <span data-testid="version">{info.version}</span> · {info.os} {info.arch} · data in{" "}
      <span data-testid="data dir">{info.data_dir}</span>
    </p>
  );
}
