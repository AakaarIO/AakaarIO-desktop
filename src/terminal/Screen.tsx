import { useEffect, useRef } from "react";
import { show } from "./sessions";

export default function Screen({ id }: { id: number }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => show(id, host.current!), [id]);
  return <div ref={host} className="h-full overflow-hidden" />;
}
