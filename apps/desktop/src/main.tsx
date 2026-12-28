import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App.tsx";
import "./shell/shell.css";
import { loadThemePreference } from "./theme/codec.ts";
import { applyThemePreference, readSystemMedia } from "./theme/use-theme.ts";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("desktop shell root element missing");
}
applyThemePreference(
  document.documentElement,
  loadThemePreference(),
  readSystemMedia((query) => window.matchMedia(query).matches),
);
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
