import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { changesWindowTarget } from "./changes";
import { startCloseGuard } from "./closeGuard";
import { ChangesWindow } from "./components/ChangesWindow";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ReviewWindow } from "./modules/review/ReviewWindow";
import { reviewWindowAuthor } from "./modules/review/window";
import { syncTerminals } from "./pty";
import "./styles.css";

async function start() {
  // Hors de Tauri (navigateur, `npm run dev`) : faux backend avec des données fictives.
  if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) {
    const { installDevMock } = await import("./devMock");
    installDevMock();
  }
  await syncTerminals().catch(() => {});
  // Fenêtre de diff d'une review (module Review) : `?review=<auteur>`.
  const reviewAuthor = reviewWindowAuthor();
  // Changements d'une conversation : `?changes=<id>`.
  const changes = changesWindowTarget();
  const mainWindow = !reviewAuthor && !changes;
  if (mainWindow) startCloseGuard();
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <ErrorBoundary scope={mainWindow ? "window" : "sideWindow"}>
        {reviewAuthor ? <ReviewWindow authorId={reviewAuthor} /> : changes ? <ChangesWindow target={changes} /> : <App />}
      </ErrorBoundary>
    </React.StrictMode>,
  );
}

start();
