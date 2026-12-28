import { useState } from "react";
import { nameOf } from "../files/paths";
import { fail } from "../store";
import { closeThen, Overlay } from "../window/Overlay";
import { discard, saveAuthor, useGit } from "./git";

const BUTTON = "rounded-[var(--radius-md)] border border-line-strong px-3 py-1.5";

/** Asks before a file goes back to an earlier version. */
export function DiscardQuestion() {
  const change = useGit((git) => git.discarding)!;
  const name = nameOf(change.path);
  const isNew = change.kind === "added";
  return (
    <Overlay label={isNew ? `Move ${name} to the trash?` : `Discard the changes in ${name}?`}>
      <div className="flex flex-col gap-3 p-4">
        <h2 className="text-ink-strong">
          {isNew ? `Move ${name} to the trash?` : `Discard the changes in ${name}?`}
        </h2>
        <p className="text-[13px] break-words text-muted">
          {isNew
            ? `${change.path} is new, so Git has no other version of it.`
            : `${change.path} goes back to what was staged, or else to the last commit. The version you have now goes to the trash.`}
        </p>
        <div className="flex justify-end gap-2 text-[13px]">
          <button type="button" onClick={() => closeThen(() => {})} className={BUTTON}>
            Keep it
          </button>
          <button
            type="button"
            onClick={() => closeThen(() => discard(change).catch(fail))}
            className={`${BUTTON} text-danger`}
          >
            {isNew ? "Move to the trash" : "Discard the changes"}
          </button>
        </div>
      </div>
    </Overlay>
  );
}

/** Asks who makes the commits, when the person's Git settings do not say it. */
export function AuthorQuestion() {
  const committing = useGit((git) => git.committing);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const field = "w-full rounded-[var(--radius-md)] border border-line-strong bg-bg px-3 py-2";
  return (
    <Overlay label="Who makes the commits?">
      <form
        className="flex flex-col gap-3 p-4 text-[13px]"
        onSubmit={(event) => {
          event.preventDefault();
          saveAuthor({ name, email }).catch((error: Error) => setError(error.message));
        }}
      >
        <h2 className="text-[14px] text-ink-strong">Who makes the commits?</h2>
        <p className="text-muted">
          Every commit names its author. This is kept in the app, and used only where your Git settings do not say
          it.
        </p>
        <input
          autoFocus
          required
          aria-label="Your name"
          placeholder="Your name"
          autoComplete="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className={field}
        />
        <input
          required
          type="email"
          aria-label="Your email address"
          placeholder="Your email address"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className={field}
        />
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <button type="submit" className={`${BUTTON} self-end`}>
          {committing ? "Save and commit" : "Save"}
        </button>
      </form>
    </Overlay>
  );
}
