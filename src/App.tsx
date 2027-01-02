import { Component, lazy, type ReactNode, Suspense, useEffect } from "react";
import { useAccount } from "./account/account";
import { usePage } from "./web/page";
import { SignIn } from "./account/SignIn";
import { onKeyDown } from "./actions";
import { beforeClose } from "./core";
import { AuthorQuestion, DiscardQuestion } from "./git/dialogs";
import { beforeQuit, start } from "./project";
import { FileFinder } from "./search/FileFinder";
import { useApp } from "./store";
import { FolderField } from "./window/FolderField";
import { Notice } from "./window/Notice";
import { Palette } from "./window/Palette";
import { Welcome } from "./window/Welcome";
import { Workspace } from "./window/Workspace";

// With its motion and the website's styles it is as large as the rest of the window, and only
// someone who is signed in sees it.
const Builder = lazy(() => import("./builder/Builder").then((page) => ({ default: page.Builder })));
const Gallery = lazy(() => import("./gallery/Gallery").then((page) => ({ default: page.Gallery })));
const Templates = lazy(() =>
  import("./templates/Templates").then((page) => ({ default: page.Templates })),
);

/** Shows what went wrong instead of an empty window. Files are saved by the core, not here. */
export class CrashScreen extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError = (error: Error) => ({ error });
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <main role="alert" className="mx-auto flex h-full max-w-lg flex-col justify-center gap-4 p-6">
        <h1 className="text-lg text-ink-strong">The window stopped because of an error</h1>
        <p className="font-mono text-[13px] break-words text-danger">{error.message}</p>
        <button
          type="button"
          autoFocus
          onClick={() => location.reload()}
          className="self-start rounded-[var(--radius-md)] bg-accent px-4 py-2 text-accent-ink"
        >
          Load the window again
        </button>
      </main>
    );
  }
}

export function App() {
  const project = useApp((state) => state.project);
  const ready = useApp((state) => state.ready);
  const overlay = useApp((state) => state.overlay);
  const signedIn = useAccount(({ account }) => account.state === "signed_in");
  const local = useAccount((state) => state.local);
  const page = usePage((state) => state.page);
  const first = signedIn ? (
    <Suspense fallback={null}>
      {page === "templates" ? <Templates /> : page === "gallery" ? <Gallery /> : <Builder />}
    </Suspense>
  ) : local ? (
    <Welcome />
  ) : (
    <SignIn />
  );
  useEffect(() => {
    void start();
    beforeClose?.(beforeQuit);
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
  return (
    <>
      {project ? <Workspace key={project.id} /> : ready && first}
      {overlay === "palette" && <Palette />}
      {overlay === "files" && project && <FileFinder />}
      {overlay === "folder" && <FolderField />}
      {overlay === "author" && <AuthorQuestion />}
      {overlay === "discard" && <DiscardQuestion />}
      <Notice />
    </>
  );
}
