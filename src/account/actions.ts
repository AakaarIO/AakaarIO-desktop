import type { Action } from "../action";
import { useApp } from "../store";
import { isSignedIn, signOut, useAccount, workWithoutAccount } from "./account";

export const goToSignIn: Action = {
  id: "account.sign-in",
  title: "Sign in to AakaarIO",
  available: () => !isSignedIn() && useAccount.getState().local && !useApp.getState().project,
  run: () => workWithoutAccount(false),
};

export const leaveAccount: Action = {
  id: "account.sign-out",
  title: "Sign out of AakaarIO",
  available: isSignedIn,
  run: signOut,
};
