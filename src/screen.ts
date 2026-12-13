// Écran du terminal de Claude Code : lecture de ses boîtes et touches envoyées comme au clavier.

/** Trait d'ouverture d'une boîte : trait plein, avec ou sans coins. */
export const BOX_TOP = /^\s*[╭┌]?[─━]{8,}[╮┐]?\s*$/;

/** Ligne sans les bordures verticales d'un cadre (anciennes versions) ni les espaces de fin. */
export function unframe(line: string): string {
  let s = line.replace(/\s+$/, "");
  const m = /^(\s*)│(.*?)(│)?$/.exec(s);
  if (m) s = m[2].replace(/\s+$/, "");
  return s;
}

export const UP = "\x1b[A";
export const DOWN = "\x1b[B";
export const ENTER = "\r";
export const SPACE = " ";
export const TAB = "\t";
/** Échap : ferme une boîte sans rien choisir. */
export const ESC = "\x1b";

/** Flèches qui déplacent le curseur d'une liste de la ligne `from` à la ligne `to`. */
export function moveKeys(from: number, to: number): string {
  const d = to - from;
  return d > 0 ? DOWN.repeat(d) : UP.repeat(-d);
}
