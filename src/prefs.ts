// Préférences d'affichage mémorisées dans le navigateur (confort local, sans importance si
// perdues) : un stockage indisponible donne la valeur par défaut et n'enregistre rien.

/** Valeur enregistrée, ou null. */
export function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Valeur enregistrée si elle fait partie de `allowed`, sinon `fallback`. */
export function loadPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const v = readPref(key);
  return (allowed as readonly (string | null)[]).includes(v) ? (v as T) : fallback;
}

export function savePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* stockage indisponible */
  }
}
