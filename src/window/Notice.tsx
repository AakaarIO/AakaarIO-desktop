import { X } from "lucide-react";
import { useEffect } from "react";
import { useApp } from "../store";
import { ActionButton } from "./ActionButton";
import { dismissNotice } from "./actions";

/** The latest message. An error stays until it is dismissed. */
export function Notice() {
  const notice = useApp((state) => state.notice);
  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = setTimeout(() => useApp.setState({ notice: null }), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return (
    <div className="fixed right-4 bottom-10 z-20 flex max-w-md items-start gap-3 rounded-[var(--radius-lg)] border border-line-strong bg-surface py-2.5 pr-2 pl-4 shadow-[var(--shadow-card)]">
      <p
        role={notice.error ? "alert" : "status"}
        className={`min-w-0 break-words ${notice.error ? "text-danger" : ""}`}
      >
        {notice.text}
      </p>
      <ActionButton action={dismissNotice}>
        <X size={14} />
      </ActionButton>
    </div>
  );
}
