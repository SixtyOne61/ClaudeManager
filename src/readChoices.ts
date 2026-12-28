// Enregistrement des cases « Lu » cochées dans une fenêtre, à part de l'affichage
// (components/ReadMarks.tsx).

/** Empreinte cochée (null : décoché) par fichier. */
export type ReadChoices = ReadonlyMap<string, string | null>;

/**
 * Choix faits depuis l'ouverture de la fenêtre. `onChange` reçoit chaque nouvel état, tout de suite ;
 * l'enregistrement suit, un choix après l'autre : le dernier clic l'emporte. En cas d'échec, retour à
 * ce qui est enregistré, sauf autre clic depuis.
 */
export function createReadChoices(onChange: (choices: ReadChoices) => void) {
  let choices: ReadChoices = new Map();
  let saving: Promise<void> = Promise.resolve();
  /** Derniers choix enregistrés : les fichiers affichés peuvent avoir été lus avant. */
  const saved = new Map<string, string | null>();
  const put = (file: string, choice: string | null | undefined) => {
    const next = new Map(choices);
    if (choice === undefined) next.delete(file);
    else next.set(file, choice);
    choices = next;
    onChange(next);
  };
  return (file: string, choice: string | null, save: () => Promise<void>, onError: (e: unknown) => void): Promise<void> => {
    put(file, choice);
    saving = saving
      .then(save)
      .then(() => void saved.set(file, choice))
      .catch((e) => {
        onError(e);
        if (choices.get(file) === choice) put(file, saved.get(file));
      });
    return saving;
  };
}
