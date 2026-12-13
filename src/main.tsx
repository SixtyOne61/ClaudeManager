import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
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
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>{reviewAuthor ? <ReviewWindow authorId={reviewAuthor} /> : <App />}</React.StrictMode>,
  );
}

start();
