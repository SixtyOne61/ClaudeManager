# Journal de plantage et paniques Rust

Status: done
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

## Comments

- **`panic = "abort"` est gardé.** Environ 150 `.lock().unwrap()` : avec `unwind`, une panique sous verrou ferait échouer tous les appels suivants, et un fil de surveillance pourrait mourir sans que rien ne le montre. Un arrêt net avec un journal est préférable. À revoir seulement si les verrous empoisonnés sont traités partout.
- Journaux dans `%APPDATA%\claude-manager\crashes\` : les 10 derniers par origine (`app`, `hook`, `statusline`, `trash`), message et pile bornés. Seuls ceux de l'app sont signalés au démarrage suivant.
- Quand un découpage de chaîne échoue, Rust cite la chaîne dans le message : cette partie est retirée, elle peut venir d'une conversation.
- La version publiée est compilée sans symboles (`strip = true`) : sa pile peut être peu lisible. L'emplacement (fichier et ligne) est toujours là.
- Vérifié par une vraie panique dans un autre processus (test Rust), puis dans un petit programme compilé avec `panic = "abort"` : journal écrit, signalé une fois. Le bandeau n'a pas été vu dans l'app elle-même.
