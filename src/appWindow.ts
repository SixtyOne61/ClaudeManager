// Fenêtres secondaires de l'app (review, Changements) : de vraies fenêtres Tauri, qu'on peut
// mettre sur un second écran. Une par étiquette : la rouvrir la ramène au premier plan, et
// `openAppWindow` renvoie alors `true`.
// Leurs droits sont dans src-tauri/capabilities/default.json, par préfixe d'étiquette.

import { WebviewWindow } from "@tauri-apps/api/webviewWindow";

export async function openAppWindow(label: string, params: Record<string, string>, title: string): Promise<boolean> {
  const existing = await WebviewWindow.getByLabel(label);
  if (existing) {
    await existing.unminimize().catch(() => {});
    await existing.setFocus().catch(() => {});
    return true;
  }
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
