import { useAccount } from "./account";
import { goToSignIn, leaveAccount } from "./actions";
import { run } from "../action";

/** Who is signed in, on the start screen. */
export function AccountLine() {
  const { account, credits } = useAccount();
  const signedIn = account.state === "signed_in";
  const action = signedIn ? leaveAccount : goToSignIn;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
      {signedIn && <span className="text-ink">{account.email}</span>}
      {signedIn && credits !== null && <span>{credits.toLocaleString()} credits</span>}
      <button type="button" onClick={() => run(action)} className="text-accent hover:underline">
        {signedIn ? "Sign out" : action.title}
      </button>
    </p>
  );
}
