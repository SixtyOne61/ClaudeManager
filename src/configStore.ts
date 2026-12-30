// Configuration de l'app, hors d'`App.tsx`. Une modification locale (`updateConfig`) s'applique
// à la valeur courante, s'affiche tout de suite puis part au backend ; les enregistrements se
// font l'un après l'autre. Tant qu'elle n'est pas confirmée, elle est rejouée sur toute config
// reçue du backend (réponse d'une autre commande, d'un enregistrement précédent) : une réponse
// en retard ne la fait ni disparaître de l'écran ni manquer au prochain enregistrement.
// L'enregistrement envoie aussi la dernière config reçue du backend : il n'en applique que les
// champs modifiés, une copie périmée n'écrase donc pas ce que le backend a changé entre-temps.
//
// - setConfig(cfg)       config reçue du backend (les modifications en attente y sont rejouées)
// - updateConfig(change) modifie puis enregistre ; rejette si l'enregistrement échoue
// - reloadConfig(load)   config relue par le backend, après les enregistrements en cours
// - getConfig()          config courante (null avant le chargement)
// - useConfig()          config courante (composants React)

import { useSyncExternalStore } from "react";
import { api, type Config } from "./api";

type Change = (c: Config) => Config;

let current: Config | null = null;
/** Dernière config reçue du backend, sans les modifications locales. */
let base: Config | null = null;
/** Modifications locales pas encore confirmées par un enregistrement, dans l'ordre. */
let pending: Change[] = [];
/** Dernier enregistrement mis en file : le suivant attend sa fin. */
let saving: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function publish(next: Config) {
  if (next === current) return;
  current = next;
  listeners.forEach((f) => f());
}

/** Config reçue du backend, avec les modifications locales encore en attente. */
export function setConfig(cfg: Config) {
  base = cfg;
  publish(pending.reduce((c, f) => f(c), cfg));
}

export function getConfig(): Config | null {
  return current;
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

export function useConfig(): Config | null {
  return useSyncExternalStore(subscribe, getConfig);
}

/**
 * Modifie la configuration courante, puis l'enregistre après les enregistrements en cours.
 * Un enregistrement envoie toutes les modifications en attente : celles qui suivent dans la
 * file n'ont alors plus rien à faire. En cas d'échec, la config du backend est relue.
 */
export function updateConfig(change: Change): Promise<void> {
  if (!current) return Promise.resolve();
  pending.push(change);
  publish(change(current));
  saving = saving.then(async () => {
    if (!pending.includes(change) || !current || !base) return;
    const sent = [...pending];
    const done = () => (pending = pending.filter((f) => !sent.includes(f)));
    let saved: Config;
    try {
      saved = await api.saveConfig(base, current);
    } catch (e) {
      done();
      api.getConfig().then(setConfig).catch(() => {});
      throw e;
    }
    done();
    setConfig(saved);
  });
  const mine = saving;
  // La file continue après un échec ; seul l'appelant le reçoit.
  saving = saving.catch(() => {});
  return mine;
}

/**
 * Config relue par le backend (`load`), à la suite des enregistrements : une modification faite
 * pendant la lecture est rejouée sur la nouvelle config, elle ne part pas de l'ancienne.
 */
export function reloadConfig(load: () => Promise<Config>): Promise<void> {
  const mine = saving.then(async () => setConfig(await load()));
  saving = mine.catch(() => {});
  return mine;
}

/** Pour les tests : état initial. */
export function resetConfigStore(cfg: Config | null = null) {
  current = cfg;
  base = cfg;
  pending = [];
  saving = Promise.resolve();
}
