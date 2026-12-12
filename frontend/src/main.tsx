import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { useLang } from "./lib/i18n";
import "./styles.css";

// Linux gets its own font stacks (see `html.os-linux` in styles.css).
if (/Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent)) {
  document.documentElement.classList.add("os-linux");
}

/** Remounts the app when the UI language changes (see `lib/i18n.ts`). */
function Root() {
  const lang = useLang((s) => s.lang);
  return <App key={lang} />;
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);
