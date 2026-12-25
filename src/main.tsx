import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles/app.css";

// Lab screens exist in development, and in builds made with VITE_LAB=1 to test spikes.
const inLab = import.meta.env.DEV || import.meta.env.VITE_LAB;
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
      <App />
    )}
  </StrictMode>,
);
