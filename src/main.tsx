import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App, CrashScreen } from "./App";
import "./styles/app.css";

// Only in lab builds (`npm run lab`). In any other build this is false, and the code behind it
// is left out.
const inLab = import.meta.env.MODE === "lab";
const Lab = inLab ? lazy(() => import("./lab")) : undefined;
const query = new URLSearchParams(location.search);
const lab = query.get("lab");
if (inLab && query.has("baseline")) void import("./lab/baseline");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {Lab && lab ? (
      <Suspense>
        <Lab name={lab} />
      </Suspense>
    ) : (
      <CrashScreen>
        <App />
      </CrashScreen>
    )}
  </StrictMode>,
);
