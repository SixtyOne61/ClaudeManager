// Menu `@…` de la zone de saisie (src/components/FileMenu.tsx) : fichiers du dossier de la
// conversation (src-tauri/src/files_list.rs), repérage de la mention en cours de frappe,
// classement flou (celui de la palette, src/palette.ts) et insertion de `@chemin/relatif`,
// syntaxe que Claude Code lit comme une référence de fichier.

import { invoke } from "@tauri-apps/api/core";
import { rankCommands } from "./palette";

export interface FileList {
  /** Chemins relatifs au dossier, séparés par `/`, triés. */
  files: string[];
  /** Limite de fichiers atteinte : liste partielle. */
  truncated: boolean;
}

/** Dernière liste connue par dossier : affichée tout de suite à l'ouverture du menu. */
const cache = new Map<string, FileList>();

export const cachedFiles = (cwd: string): FileList | undefined => cache.get(cwd);

/** Relit la liste auprès du backend (qui la garde lui-même quelques secondes). */
export async function loadFiles(cwd: string): Promise<FileList> {
  const list = await invoke<FileList>("list_files", { cwd });
  cache.set(cwd, list);
  return list;
}

/**
 * Mention en cours de frappe juste avant le curseur : `@` en début de texte ou après un blanc,
 * suivi d'un chemin sans blanc ni guillemet. Renvoie la position du `@` et le texte tapé après,
 * sinon null (`a@b.fr`, `@"chemin"` déjà complet…).
 */
export function mentionQuery(text: string, caret: number = text.length): { start: number; query: string } | null {
  const m = /(^|\s)@([^\s"@]*)$/.exec(text.slice(0, caret));
  return m ? { start: m.index + m[1].length, query: m[2] } : null;
}

/** Mention insérée : `@chemin`, entre guillemets si le chemin contient un blanc. */
export const fileMention = (path: string) => (/\s/.test(path) ? `@"${path}"` : `@${path}`);

/**
 * Texte après le choix de `path` : `@requête` (de `start` au curseur) devient la mention suivie
 * d'un espace ; la suite du message est gardée. Renvoie le texte et la position du curseur.
 */
export function applyFilePick(text: string, start: number, caret: number, path: string): { text: string; caret: number } {
  const head = text.slice(0, start) + fileMention(path) + " ";
  const rest = text.slice(caret).replace(/^[ \t]+/, "");
  return { text: head + rest, caret: head.length };
}

export interface FileEntry {
  path: string;
  /** Nom du fichier (cherché en premier). */
  label: string;
  /** Chemin complet (cherché aussi, avec moins de poids). */
  hint: string;
}

export const toFileEntries = (files: string[]): FileEntry[] =>
  files.map((path) => ({ path, label: path.slice(path.lastIndexOf("/") + 1), hint: path }));

/** Fichiers correspondant à la saisie, les meilleurs d'abord (classement de la palette). */
export const rankFiles = (entries: FileEntry[], query: string, limit: number): FileEntry[] =>
  rankCommands(entries, query.replace(/\\/g, "/"), limit);
