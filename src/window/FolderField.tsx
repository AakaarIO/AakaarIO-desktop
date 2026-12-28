import { useState } from "react";
import { openProject } from "../project";
import { useApp } from "../store";
import { Overlay } from "./Overlay";

/** Stands in for the system's folder dialog where there is none: in a browser. */
export function FolderField() {
  const [path, setPath] = useState("");
  const [error, setError] = useState("");
  return (
    <Overlay label="Open folder">
      <form
        className="p-4"
        onSubmit={(event) => {
          event.preventDefault();
          openProject(path).then(
            () => useApp.setState({ overlay: null }),
            (error: Error) => setError(error.message),
          );
        }}
      >
        <input
          autoFocus
          aria-label="Path of the folder"
          placeholder="Path of the folder"
          spellCheck={false}
          value={path}
          onChange={(event) => setPath(event.target.value)}
          className="w-full rounded-[var(--radius-md)] border border-line-strong bg-bg px-3 py-2 font-mono text-[13px]"
        />
        {error && (
          <p role="alert" className="mt-2 text-danger">
            {error}
          </p>
        )}
      </form>
    </Overlay>
  );
}
