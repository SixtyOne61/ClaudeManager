// Textes et détails de l'écran d'erreur (src/components/ErrorBoundary.tsx).
//
// Les textes sont ici, et non dans le catalogue de src/i18n : cet écran doit s'afficher même si
// l'erreur vient des traductions. Une langue traduite par Claude voit donc le français.

import { currentLanguage } from "./i18n";

const FR = {
  windowTitle: "L'interface a rencontré une erreur",
  windowHelp: "Les conversations ouvertes dans le terminal continuent de tourner : après « Recharger », rouvrez-les pour les retrouver.",
  sideWindowHelp: "Les conversations ouvertes ne sont pas touchées.",
  tabTitle: "Cette conversation ne peut pas s'afficher",
  tabHelp: "Son terminal n'est pas arrêté, et le reste de l'app reste utilisable.",
  viewTitle: "Cette vue ne peut pas s'afficher",
  viewHelp: "Le reste de l'app reste utilisable.",
  copy: "Copier les détails",
  copied: "Détails copiés",
  details: "Détails",
  reload: "Recharger",
  retry: "Réessayer",
};

export type ErrorTexts = typeof FR;

const EN: ErrorTexts = {
  windowTitle: "The interface ran into an error",
  windowHelp: "Conversations open in the terminal keep running: after “Reload”, reopen them to get back to them.",
  sideWindowHelp: "Open conversations are not affected.",
  tabTitle: "This conversation can't be displayed",
  tabHelp: "Its terminal has not been stopped, and the rest of the app still works.",
  viewTitle: "This view can't be displayed",
  viewHelp: "The rest of the app still works.",
  copy: "Copy details",
  copied: "Details copied",
  details: "Details",
  reload: "Reload",
  retry: "Try again",
};

export function errorTexts(language: () => string = currentLanguage): ErrorTexts {
  try {
    return language().startsWith("en") ? EN : FR;
  } catch {
    return FR;
  }
}

/** Message d'une valeur lancée, quelle qu'elle soit (`throw null` compris). */
export function thrownMessage(thrown: unknown): string {
  try {
    return (thrown instanceof Error && (thrown.message || thrown.name)) || String(thrown);
  } catch {
    return "?";
  }
}

/** Texte de « Copier les détails ». */
export function errorDetails(thrown: unknown, componentStack: string | null, context: { version: string | null; at: Date }): string {
  const stack = thrown instanceof Error ? thrown.stack : null;
  return [
    `Claude Manager ${context.version ?? "?"} - ${context.at.toISOString()}`,
    thrownMessage(thrown),
    stack && `Stack:\n${stack.trim()}`,
    componentStack && `Components:\n${componentStack.replace(/^\n+/, "").trimEnd()}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
