// Fenêtres secondaires de l'app (review, Changements) : de vraies fenêtres Tauri, qu'on peut
// mettre sur un second écran. Une par étiquette : la rouvrir la ramène au premier plan, et
// `openAppWindow` renvoie alors `true`.
// Leurs droits sont dans src-tauri/capabilities/default.json, par préfixe d'étiquette.

import { WebviewWindow } from "@tauri-apps/api/webviewWindow";

async function bringToFront(label: string): Promise<boolean> {
  const existing = await WebviewWindow.getByLabel(label);
  await existing?.unminimize().catch(() => {});
  await existing?.setFocus().catch(() => {});
  return !!existing;
}

/** Ramène la fenêtre principale au premier plan. */
export async function showMainWindow(): Promise<void> {
  await bringToFront("main");
}

export async function openAppWindow(label: string, params: Record<string, string>, title: string): Promise<boolean> {
  if (await bringToFront(label)) return true;
  new WebviewWindow(label, {
    url: `index.html?${new URLSearchParams(params)}`,
    title,
    width: 1360,
    height: 880,
    minWidth: 760,
    minHeight: 480,
    theme: "dark",
    backgroundColor: "#0f1115",
    center: true,
  });
  return false;
}
