/** Paths in a project are relative to its folder, with "/" between names. */

export const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
export const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const isIn = (path: string, folder: string) =>
  path === folder || path.startsWith(`${folder}/`);

/** The path something has after `from` was renamed to `to`. */
export const moved = (path: string, from: string, to: string) =>
  isIn(path, from) ? to + path.slice(from.length) : path;
