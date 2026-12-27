import { Atom, Braces, File, FileCode, FileText, Folder, FolderOpen, Hash, Image, type LucideIcon } from "lucide-react";
import type { Row } from "./tree";

const ICONS: [names: RegExp, icon: LucideIcon, color: string][] = [
  [/\.[jt]sx$/, Atom, "#61dafb"],
  [/\.[cm]?ts$/, FileCode, "#6aa9ff"],
  [/\.[cm]?js$/, FileCode, "#f0db4f"],
  [/\.(html|py|rs|go|sh)$/, FileCode, "#e8915f"],
  [/\.(json|jsonc|toml|ya?ml)$/, Braces, "#e8c15a"],
  [/\.(css|scss)$/, Hash, "#c586ff"],
  [/\.(md|mdx|txt)$/, FileText, "#9aa7ff"],
  [/\.(png|jpe?g|gif|svg|webp|avif|ico)$/, Image, "#7ddc9a"],
];

export function FileIcon({ name, kind, open }: Pick<Row, "name" | "kind" | "open">) {
  const [, Icon, color] =
    kind === "folder"
      ? [null, open ? FolderOpen : Folder, "var(--c-muted)"]
      : (ICONS.find(([names]) => names.test(name)) ?? [null, File, "var(--c-muted)"]);
  return <Icon size={14} strokeWidth={1.8} color={color} className="shrink-0" aria-hidden />;
}
