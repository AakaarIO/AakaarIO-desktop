import { ArrowRight, CircleAlert, ExternalLink } from "lucide-react";
import { useState } from "react";
import icon from "../../src-tauri/icons/icon.svg";
import { openWebsite } from "../core";
import { fail } from "../store";
import { AppInfo } from "../window/AppInfo";
import { signIn, useAccount, useCode, workWithoutAccount } from "./account";
import room from "./room.webp";

/**
 * Signing in happens on the website, in the person's browser, which then opens this app again.
 * The room and the words are the website's.
 */
export function SignIn() {
  const waiting = useAccount((state) => state.waiting);
  const fromBrowser = useAccount((state) => state.problem);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const problem = error || fromBrowser;

  const attempt = (work: () => Promise<unknown>) => async () => {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await work();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
    setBusy(false);
  };
  const open = attempt(signIn);
  const submit = attempt(() => useCode(code));

  return (
    <main
      className="flex h-full flex-col items-center justify-center gap-4 overflow-y-auto bg-cover bg-center p-6"
      style={{ backgroundImage: `url(${room})` }}
    >
      <p className="flex items-center gap-2 text-3xl font-bold tracking-tight text-ink-strong">
        <img src={icon} alt="" className="size-9" />
        <span>
          Aakaar<span className="text-accent">IO</span>
        </span>
      </p>
      <div className="flex w-full max-w-[400px] flex-col gap-4 rounded-3xl border border-accent/40 bg-[rgb(30_19_16/0.82)] px-7 pt-7 pb-5 shadow-[var(--shadow-card)] backdrop-blur-xl">
        <div>
          <h1 className="text-center text-2xl font-bold tracking-tight text-ink-strong">
            Welcome <span className="text-accent">back</span>
          </h1>
          <p className="mt-1.5 text-center text-[13px] text-ink">
            {waiting
              ? "Finish signing in in your browser. It then asks to open this app."
              : "Sign in on aakaario.com to continue building with AakaarIO."}
          </p>
        </div>
        <button
          type="button"
          autoFocus
          disabled={busy}
          onClick={open}
          className={`flex h-11 items-center justify-center gap-2 rounded-[13px] font-bold disabled:opacity-70 ${waiting ? "border border-line-strong text-ink-strong" : "bg-accent text-accent-ink"}`}
        >
          {waiting ? "Open the browser again" : "Sign in with AakaarIO"}
          {waiting ? <ExternalLink size={15} /> : <ArrowRight size={15} />}
        </button>
        {waiting && (
          <form
            className="flex flex-col gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <label htmlFor="sign-in-code" className="text-[13px] font-semibold text-ink-strong">
              Code from the website
            </label>
            <div className="flex gap-2">
              <input
                id="sign-in-code"
                spellCheck={false}
                autoComplete="off"
                placeholder="Only if the app did not open"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                className="h-[42px] min-w-0 flex-1 rounded-xl border border-line-strong bg-white/5 px-3 font-mono text-[13px] text-ink-strong placeholder:font-sans placeholder:text-muted"
              />
              <button
                type="submit"
                disabled={busy || !code.trim()}
                className="rounded-xl bg-accent px-4 font-bold text-accent-ink disabled:opacity-50"
              >
                Continue
              </button>
            </div>
          </form>
        )}
        {problem && (
          <p
            role="alert"
            className="flex gap-2 rounded-[10px] border border-danger/30 bg-danger/10 px-3 py-2.5 text-[13px] text-ink-strong"
          >
            <CircleAlert size={15} className="mt-0.5 shrink-0 text-danger" />
            {problem}
          </p>
        )}
        <div className="flex flex-col items-center gap-2 text-[13px] text-ink">
          <p>
            Don’t have an account?{" "}
            <LinkButton onClick={() => openWebsite("signup").catch(fail)}>Sign up</LinkButton>
          </p>
          <LinkButton onClick={() => workWithoutAccount(true).catch(fail)}>
            Work on this computer without signing in
          </LinkButton>
        </div>
      </div>
      <div className="rounded-[var(--radius-md)] bg-bg/70 px-3 py-1">
        <AppInfo />
      </div>
    </main>
  );
}

function LinkButton(button: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...button}
      className="rounded-[var(--radius-xs)] text-accent hover:underline"
    />
  );
}
