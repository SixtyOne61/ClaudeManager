// Brouillons de la zone de saisie : texte et pièces jointes pas encore envoyés, gardés par
// conversation sur le disque (voir src-tauri/src/drafts.rs), retrouvés à la réouverture de
// l'onglet et au redémarrage.
//
// - Contenu de la zone (`InputContent`) : fonctions pures. Pendant la modification d'un message,
//   le brouillon d'avant est mis de côté (`aside`) : c'est lui qui est enregistré, et il revient
//   à la fin, message relancé ou non.
// - Enregistrement : au plus un par `SAVE_DELAY_MS` pendant la frappe, tout de suite quand la
//   zone se vide, et `flushBeforeExit` avant de quitter. Les écritures se suivent, jamais en parallèle.

import { api } from "./api";
import { sleep } from "./async";

/** Brouillon enregistré. */
export interface Draft {
  text: string;
  /** Chemins des pièces jointes. */
  paths: string[];
}

/** Brouillon relu : `missing`, les pièces jointes disparues du disque (absentes de `paths`). */
export interface SavedDraft extends Draft {
  missing: string[];
}

interface Content<A> {
  text: string;
  attachments: A[];
}

/** Contenu de la zone de saisie ; `aside` : brouillon mis de côté pendant une modification. */
export interface InputContent<A> extends Content<A> {
  aside: Content<A> | null;
}

export const emptyInput = <A>(): InputContent<A> => ({ text: "", attachments: [], aside: null });

/** Début de modification : `message` remplace le brouillon, mis de côté. */
export function startEditing<A>(s: InputContent<A>, message: Content<A>): InputContent<A> {
  return { ...message, aside: s.aside ?? { text: s.text, attachments: s.attachments } };
}

/** Fin de modification (abandonnée ou relancée) : le brouillon d'avant revient. */
export function endEditing<A>(s: InputContent<A>): InputContent<A> {
  return s.aside ? { ...s.aside, aside: null } : s;
}

/** Brouillon relu, placé avant ce qui a pu être tapé entre-temps. */
export function restoreDraft<A>(s: InputContent<A>, saved: Content<A>): InputContent<A> {
  const add = (c: Content<A>): Content<A> => ({
    text: saved.text && c.text ? `${saved.text}\n${c.text}` : saved.text || c.text,
    attachments: [...saved.attachments, ...c.attachments],
  });
  return s.aside ? { ...s, aside: add(s.aside) } : { ...add(s), aside: null };
}

/** Ce qu'il faut enregistrer : le brouillon, jamais le message en cours de modification. */
export function draftOf<A extends { path: string }>(s: InputContent<A>): Draft {
  const { text, attachments } = s.aside ?? s;
  return { text, paths: attachments.map((a) => a.path) };
}

/**
 * Envoie le contenu de la zone, puis la vide. Envoi refusé : l'erreur remonte et rien ne change.
 * Message modifié (`editing`) : `endEditing` s'en charge, le brouillon mis de côté est gardé.
 */
export async function sendInput<A>(send: () => Promise<void>, update: (f: (s: InputContent<A>) => InputContent<A>) => void, editing: boolean): Promise<void> {
  await send();
  if (editing) return;
  // Une modification a commencé pendant l'envoi : ce qui est parti est le brouillon mis de côté.
  update((s) => (s.aside ? { ...s, aside: { text: "", attachments: [] } } : emptyInput()));
}

export const SAVE_DELAY_MS = 500;

const isEmpty = (d: Draft) => !d.text.trim() && !d.paths.length;
const keyOf = (d: Draft) => (isEmpty(d) ? "" : JSON.stringify([d.text, d.paths]));

/** Brouillons à écrire, par conversation. */
const pending = new Map<string, { draft: Draft; timer: ReturnType<typeof setTimeout> }>();
/** Dernier contenu lu ou confié à l'enregistrement (`keyOf`) : rien à écrire s'il n'a pas changé. */
const known = new Map<string, string>();
let writes: Promise<void> = Promise.resolve();

function writeNow(sessionId: string) {
  const p = pending.get(sessionId);
  if (!p) return;
  clearTimeout(p.timer);
  pending.delete(sessionId);
  writes = writes
    .then(() => api.draftWrite(sessionId, p.draft))
    .catch(() => {
      // Écriture ratée : le prochain changement réessaie, même s'il redonne ce contenu.
      if (known.get(sessionId) === keyOf(p.draft)) known.delete(sessionId);
    });
}

/** Brouillon de la conversation, ou null. */
export async function loadDraft(sessionId: string): Promise<SavedDraft | null> {
  writeNow(sessionId);
  await writes;
  const saved = await api.draftRead(sessionId).catch(() => null);
  // Pièce jointe disparue : contenu différent de celui du disque, il sera réécrit sans elle.
  if (saved?.missing.length) known.delete(sessionId);
  else known.set(sessionId, saved ? keyOf(saved) : "");
  return saved;
}

/** Enregistre le brouillon un peu plus tard ; tout de suite s'il est vide (effacé). */
export function saveDraft(sessionId: string, draft: Draft) {
  if (known.get(sessionId) === keyOf(draft)) return;
  known.set(sessionId, keyOf(draft));
  const waiting = pending.get(sessionId);
  if (waiting) waiting.draft = draft;
  else pending.set(sessionId, { draft, timer: setTimeout(() => writeNow(sessionId), SAVE_DELAY_MS) });
  if (isEmpty(draft)) writeNow(sessionId);
}

/** Écrit tout ce qui attend. Ne lève pas d'erreur. */
export function flushDrafts(): Promise<void> {
  for (const id of [...pending.keys()]) writeNow(id);
  return writes;
}

const EXIT_WAIT_MS = 2000;

/** Avant de fermer l'app : écrit tout ce qui attend, sans rester bloqué sur un disque qui ne répond pas. */
export async function flushBeforeExit(): Promise<void> {
  await Promise.race([flushDrafts(), sleep(EXIT_WAIT_MS)]);
}
