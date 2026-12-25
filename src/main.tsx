import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles/app.css";

// Lab screens exist in development, and in builds made with VITE_LAB=1 to test spikes.
const Lab =
  import.meta.env.DEV || import.meta.env.VITE_LAB ? lazy(() => import("./lab")) : undefined;
const lab = new URLSearchParams(location.search).get("lab");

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
