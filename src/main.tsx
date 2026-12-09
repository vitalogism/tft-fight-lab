import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/app.css";
import "./styles/plate.css";
// The brand layer: fightlab.css (Newsreader, JetBrains Mono), or nashmax.css in the NashMax
// build (vite.config.ts).
import "@brand/theme.css";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
