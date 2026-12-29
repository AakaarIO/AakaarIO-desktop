import { create } from "zustand";
import { core, openWebsite } from "../core";
import type { Account, AccountNews } from "../core/bindings";
import { CoreError } from "../core/client";
import { fail } from "../store";

interface State {
  account: Account;
  /** Null while not known, or if AakaarIO cannot be reached. */
  credits: number | null;
  /** The person chose to work without signing in. */
  local: boolean;
  /** The browser was opened to sign in, and has not answered yet. */
  waiting: boolean;
  /** Why signing in from the browser did not work. */
  problem: string;
}

/** The setting that keeps `local` for the next start. */
const LOCAL = "without_account";

export const useAccount = create<State>()(() => ({
  account: { state: "signed_out" },
  credits: null,
  local: false,
  waiting: false,
  problem: "",
}));

export const isSignedIn = () => useAccount.getState().account.state === "signed_in";

function hear({ account, problem }: AccountNews) {
  const signedIn = account.state === "signed_in";
  useAccount.setState({ account, problem: problem ?? "" });
  if (signedIn) useAccount.setState({ waiting: false });
  else useAccount.setState({ credits: null });
  if (signedIn) void loadCredits();
}

/** Finds out who is signed in, and follows it: signing in ends outside this window. */
export async function loadAccount() {
  const [local] = await Promise.all([
    core.call({ cmd: "load_setting", key: LOCAL }),
    core.subscribe({ stream: "account" }, hear),
  ]);
  const account = await core.call({ cmd: "account" });
  useAccount.setState({ account, local: local === true });
  void loadCredits();
}

export async function loadCredits() {
  if (!isSignedIn()) return;
  try {
    useAccount.setState({ credits: await core.call({ cmd: "credits" }) });
  } catch (error) {
    useAccount.setState({ credits: null });
    if (!(error instanceof CoreError) || error.code !== "signed_out") return; // Offline is fine.
    fail(new Error("Your AakaarIO session has ended. Please sign in again."));
  }
}

/** Opens the website's page that signs this app in. The rest happens there. */
export async function signIn() {
  useAccount.setState({ problem: "" });
  await openWebsite("connect");
  useAccount.setState({ waiting: true });
}

/** For when the browser could not open the app: the person copies the code from the website. */
export const useCode = (code: string) => core.call({ cmd: "finish_sign_in", answer: code });

export async function signOut() {
  await core.call({ cmd: "sign_out" });
  await workWithoutAccount(false);
}

/** False shows the sign-in page again. */
export async function workWithoutAccount(local: boolean) {
  useAccount.setState({ local, waiting: false, problem: "" });
  await core.call({ cmd: "save_setting", key: LOCAL, value: local });
}
