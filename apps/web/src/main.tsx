import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
const show = (Screen: typeof App) =>
  root.render(
    <StrictMode>
      <Screen />
    </StrictMode>,
  );

// The build removes this branch, and the made-up data with it.
if (import.meta.env.DEV && new URLSearchParams(window.location.search).get("demo") === "1") {
  void import("./demo/Demo").then(({ Demo }) => show(Demo));
} else {
  show(App);
}
