# Journal de plantage et paniques Rust

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : fiabilité.

## Constat

`panic = "abort"` (`src-tauri/Cargo.toml:62`) : une panique dans n'importe quel fil arrête l'app et tous ses terminaux. Aucun `panic::set_hook` : il n'en reste aucune trace.

## Ce qu'on veut

- Une panique écrit dans le dossier de l'app la date, la version, le message, l'emplacement et la pile si elle est disponible. Rien n'est envoyé.
- Taille ou nombre de journaux limité. Pas de contenu de conversation ajouté par le journal.
- Au démarrage suivant, un message discret signale le plantage et ouvre le journal.
- Les sous-commandes `hook` et `statusline` peuvent écrire un journal, mais jamais sur leur sortie standard.
- Évaluer `panic = "unwind"` : une panique dans un fil n'arrêterait plus tout, mais un verrou empoisonné ferait échouer les `.lock().unwrap()` suivants. Ne changer que si ce point est traité ; sinon noter la décision dans `## Comments`.

## Vérifications

- Panique provoquée dans une version de test : journal écrit, message au démarrage suivant, une seule fois.
