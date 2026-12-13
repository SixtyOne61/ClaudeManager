// Messages éphémères en bas de la fenêtre, hors d'`App.tsx` : en afficher un ne redessine que
// leur liste (`Toasts`), pas l'app.
//
// - toast(texte, erreur?)  affiche un message (3,5 s ; 8 s pour une erreur)
// - showError(e)           affiche une erreur (texte de `errorMessage`)
// - dismissToast(id)       ferme un message
// - useToasts()            messages affichés (composants React)

import { useSyncExternalStore } from "react";
import { errorMessage } from "./api";

export interface Toast {
  id: number;
  text: string;
  error?: boolean;
}

let toasts: Toast[] = [];
let lastId = 0;
const listeners = new Set<() => void>();

function publish(next: Toast[]) {
  toasts = next;
  listeners.forEach((f) => f());
}

export function toast(text: string, error = false) {
  const id = ++lastId;
  publish([...toasts, { id, text, error }]);
  setTimeout(() => dismissToast(id), error ? 8000 : 3500);
}

export function showError(e: unknown) {
  toast(errorMessage(e), true);
}

export function dismissToast(id: number) {
  if (toasts.some((x) => x.id === id)) publish(toasts.filter((x) => x.id !== id));
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(subscribe, () => toasts);
}
