// Fonctions stables pour les composants mémorisés (`memo`) : `App.tsx` recrée ses actions à
// chaque rendu (elles lisent l'état courant) ; passées telles quelles, elles feraient
// redessiner la barre latérale et la vue projet à chaque fois. `fn(clé, f)` renvoie toujours la
// même fonction pour une clé donnée, qui appelle la dernière `f` reçue (celle du dernier rendu).
// `group(clé, objet)` fait de même pour un objet de fonctions (ex. actions des hubs).
// `get(clé)` renvoie la même enveloppe sans rien enregistrer : pour un abonnement créé avant
// le premier rendu complet (tant que `fn` n'a pas été appelé, elle ne fait rien et renvoie
// `undefined`).
//
// `fn` et `group` ne s'appellent que pendant le rendu ; les fonctions renvoyées ne servent que
// dans des gestionnaires d'évènements ou des effets (jamais pendant le rendu d'un enfant).

import { useRef } from "react";

type AnyFn = (...args: any[]) => any;

interface Stable {
  fn<F extends AnyFn>(key: string, f: F): F;
  get<F extends AnyFn>(key: string): (...args: Parameters<F>) => ReturnType<F> | undefined;
  group<T extends Record<string, AnyFn | undefined>>(key: string, obj: T): T;
}

function createStable(): Stable {
  const latest = new Map<string, AnyFn>();
  const wrappers = new Map<string, AnyFn>();
  const groups = new Map<string, Record<string, AnyFn | undefined>>();
  const get = (key: string): AnyFn => {
    let w = wrappers.get(key);
    if (!w) {
      w = (...args: unknown[]) => latest.get(key)?.(...args);
      wrappers.set(key, w);
    }
    return w;
  };
  const fn = <F extends AnyFn>(key: string, f: F): F => {
    latest.set(key, f);
    return get(key) as F;
  };
  const group = <T extends Record<string, AnyFn | undefined>>(key: string, obj: T): T => {
    const next: Record<string, AnyFn | undefined> = {};
    for (const [k, v] of Object.entries(obj)) next[k] = v ? fn(`${key}.${k}`, v) : undefined;
    const prev = groups.get(key);
    // Mêmes fonctions présentes (les enveloppes sont stables) : le même objet est renvoyé.
    const same = prev && Object.keys(prev).length === Object.keys(next).length && Object.keys(next).every((k) => prev[k] === next[k]);
    if (same) return prev as T;
    groups.set(key, next);
    return next as T;
  };
  return { fn, get, group };
}

export function useStable(): Stable {
  const ref = useRef<Stable | null>(null);
  if (!ref.current) ref.current = createStable();
  return ref.current;
}
