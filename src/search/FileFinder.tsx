import { useEffect, useState } from "react";
import { core } from "../core";
import { openFile, useTabs } from "../editor/tabs";
import { FileIcon } from "../files/FileIcon";
import { nameOf, parent } from "../files/paths";
import { fail, useApp } from "../store";
import { Picker } from "../window/Picker";

/** Opens a file by a part of its path. Before the first letter it offers the other open tabs. */
export function FileFinder() {
  const project = useApp((state) => state.project!.id);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<string[] | null>(null);
  useEffect(() => {
    if (!query.trim()) return setFound(null);
    let current = true;
    core
      .call({ cmd: "find_files", project, query })
      .then((paths) => current && setFound(paths), fail);
    return () => {
      current = false;
    };
  }, [project, query]);

  const { open, active } = useTabs.getState();
  const paths = found ?? open.filter((path) => path !== active);
  return (
    <Picker
      label="Go to file"
      query={query}
      onQuery={setQuery}
      empty={found ? "Nothing found." : "Type a part of the name or the path."}
      choices={paths.map((path) => ({
        id: path,
        icon: <FileIcon name={nameOf(path)} kind="file" open={false} />,
        title: nameOf(path),
        detail: parent(path),
        run: () => openFile(path).catch(fail),
      }))}
    />
  );
}
