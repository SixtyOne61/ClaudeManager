// Interruption d'un tour avant toute réponse de Claude (✏️ sur le dernier message, Arrêter, Échap).
//
// Claude Code remet alors le message dans sa zone de saisie sans rien signaler : ni hook `Stop`,
// ni ligne `[Request interrupted…]` dans le `.jsonl` (constaté en v2.1.358). L'état resterait
// « en cours », et le bandeau d'activité affiché. L'écran du terminal, lui, n'a plus
// d'indicateur : après un Échap, il est relu, et l'état passe « à toi » (voir activity.rs).
//
// - screenShowsWork(lines)        l'écran montre un tour en cours
// - watchInterrupt(id, read)      à appeler juste après un Échap ; renvoie l'arrêt du suivi

import { invoke } from "@tauri-apps/api/core";
import { getActivity } from "./activity";

/** Délai avant la première lecture (l'écran est redessiné), puis entre deux lectures. */
const FIRST_MS = 700;
const RETRY_MS = 500;
/** Au-delà, l'Échap n'a pas interrompu le tour (il a fermé un menu, par exemple). */
const GIVE_UP_MS = 5000;

/** Ligne de l'indicateur : symbole en début de ligne, puis texte avec points de suspension. */
const SPINNER_RE = /^\s*[·✢✳✶✻✽*]\s+\S.*(?:…|\.\.\.)/;

export function screenShowsWork(lines: string[]): boolean {
  return lines.some((l) => /esc to interrupt/i.test(l) || SPINNER_RE.test(l));
}

export function watchInterrupt(sessionId: string, read: () => string[]): () => void {
  const at = Date.now();
  let timer: ReturnType<typeof setTimeout>;
  const check = () => {
    const a = getActivity(sessionId);
    // Déjà signalé, ou évènement plus récent que l'Échap (nouveau message, outil) : rien à corriger.
    if (a?.state !== "running" || a.at > at) return;
    const lines = read();
    if (lines.some((l) => l.trim()) && !screenShowsWork(lines)) {
      invoke("activity_interrupted", { sessionId, at }).catch(() => {});
      return;
    }
    if (Date.now() - at < GIVE_UP_MS) timer = setTimeout(check, RETRY_MS);
  };
  timer = setTimeout(check, FIRST_MS);
  return () => clearTimeout(timer);
}
