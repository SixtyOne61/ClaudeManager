# Tâches planifiées

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md) (*Module*, *Projet*, *Hors projet*, *Conversation*, *État*, *Veille*, *Worktree*, *Notification système*). Termes propres au module : *Tâche planifiée*, *Exécution*, *Compte rendu*.

Décisions :

- [ADR 0016](../../docs/adr/0016-taches-planifiees-sans-clic.md) : ce que l'app fait seule une fois une tâche activée.
- [ADR 0002](../../docs/adr/0002-observer-la-messagerie-de-claude-code.md) : l'app n'agit que sur un clic. L'ADR 0016 y ajoute une exception, comme l'[ADR 0009](../../docs/adr/0009-file-de-tickets-sans-surveillance.md) pour la file.
- [ADR 0005](../../docs/adr/0005-gestion-de-versions-dans-le-coeur.md) : c'est l'app qui commit. Respecté.
- [ADR 0008](../../docs/adr/0008-permissions-en-cartes-dans-la-conversation.md) : l'app ne répond jamais à une permission. Respecté.

## Objectif

Confier à Claude un travail d'entretien ou de synthèse qui revient, sans avoir à y penser : retirer le code inutilisé, supprimer les données devenues inutiles, résumer le travail de la semaine. La tâche tourne seule à l'heure prévue et rend un **compte rendu** (CR). C'est ce CR que l'utilisateur lit, et dont il peut discuter.

## Principes

- **Nouveau module** *Tâches planifiées* (anglais : *Scheduled tasks*), désactivé par défaut. Désactivé, rien ne se lance ; les tâches et les CR sont conservés.
- **Activer une tâche vaut accord** pour ses exécutions futures. L'app fait alors seule, et seulement : lancer la conversation, commiter sur une branche dédiée, reprendre après la limite d'utilisation. Elle ne pousse, ne fusionne et ne soumet jamais.
- **Une exécution est une conversation normale** dans le terminal intégré (ADR 0001), rangée dans son projet. On peut l'ouvrir pendant qu'elle tourne.
- **Une seule exécution à la fois**, toutes tâches confondues. Les autres attendent leur tour.
- L'app doit être ouverte. Aucun service en arrière-plan.

## Définir une tâche

| Champ | Valeurs |
|---|---|
| **Nom** | texte |
| **Consigne** | le prompt envoyé à Claude |
| **Projets** | un ou plusieurs projets cochés |
| **Action** | *Rapport*, *Modifier le code* ou *Nettoyer sur place* (voir plus bas) |
| **Compte rendu** | *Un par projet* ou *Un seul, global* |
| **Fréquence** | chaque jour, certains jours de la semaine, ou un jour du mois ; à une heure locale |
| **Mode de permission** | un mode de `claude --permission-mode` ; `auto` proposé par défaut |
| **Active** | oui / non |

- *Global* n'est possible qu'avec l'action *Rapport*.
- Un jour du mois absent (le 31 en avril) devient le dernier jour du mois.
- `bypassPermissions` affiche un avertissement : une suppression erronée hors de git peut être définitive.
- **Lancer maintenant** exécute la tâche tout de suite, même inactive, sans décaler l'échéance suivante.
- Modèles proposés à la création, modifiables : « Retirer le code inutilisé » (*Modifier le code*), « Supprimer les fichiers de projet inutilisés » (*Modifier le code*), « Vider les artefacts et les données de Claude Code » (*Nettoyer sur place*), « Résumer le travail de la semaine » (*Rapport*, global).

## Les trois actions

### Rapport

- Un CR par projet : dans le dossier du projet. Global : une seule conversation *Hors projet*, qui reçoit la liste des dossiers et y accède par `--add-dir`.
- Lecture seule : outils d'édition refusés au lancement (`--disallowed-tools`), et consigne de ne rien modifier. Le shell reste disponible (`git log`), donc la garantie n'est pas totale : si l'état git du projet a changé à la fin, le CR le signale.

### Modifier le code

- **Git seulement.** Claude travaille dans un nouveau worktree. Le dossier de l'utilisateur n'est pas touché.
- L'app ajoute à la consigne : ne pas commiter. À la fin, elle commit tout le worktree sur sa branche, sans push. Rien de modifié : pas de commit, et le CR le dit.
- Le CR porte le nom de la branche et le hash du commit.
- Le worktree est gardé tant que le CR n'est pas traité : la conversation en a besoin pour reprendre.
- Si la branche de l'exécution précédente n'est pas encore traitée pour ce projet, l'exécution est **sautée**, avec la raison : sinon les mêmes suppressions s'empileraient sur plusieurs branches.

### Nettoyer sur place

- Pour ce qu'un worktree ne contient pas : `dist`, `target`, `node_modules`, caches, logs, et les données de Claude Code du projet (vieilles conversations, worktrees abandonnés).
- La consigne ajoutée par l'app impose :
  - la **Corbeille**, jamais une suppression définitive, avec la commande à utiliser sous Windows et macOS ;
  - de ne toucher à aucun fichier suivi par git ;
  - de ne pas toucher aux conversations ouvertes, dont l'app donne les identifiants, ni aux worktrees qui ont du travail non commité ou non fusionné ;
  - de lister dans le CR chaque élément supprimé et sa taille.
- C'est une consigne, pas un verrou : rien n'empêche techniquement Claude de supprimer autrement. L'app compare l'état git avant et après, et signale dans le CR tout fichier suivi qui a changé.
- L'espace disque n'est libéré qu'une fois la Corbeille vidée. Windows peut aussi supprimer définitivement un dossier trop gros pour elle : la commande fournie doit échouer dans ce cas, et le CR le signaler.
- Attend qu'aucune conversation du projet ne soit *en cours*, pour ne pas vider `target` pendant un build.

### Projets sans git

Perforce ou sans gestion de versions : **Rapport seulement**. Ces projets sont grisés, avec la raison, pour les deux autres actions.

## Échéances

- L'app calcule la prochaine échéance de chaque tâche active, et vérifie chaque minute ainsi qu'à la sortie de veille du PC.
- **Rattrapage** : app fermée ou PC éteint à l'heure prévue, la tâche part à la prochaine ouverture, **une seule fois**, même si plusieurs échéances sont passées. Le CR indique l'heure prévue.
- Créer, réactiver une tâche ou changer sa fréquence ne déclenche aucun rattrapage.
- Une échéance qui tombe pendant que la même tâche tourne ou attend est ignorée.
- PC gardé éveillé pendant une exécution (`KeepAwake`, partagé avec la file : l'un ne doit pas relâcher l'autre). L'app ne réveille pas un PC en veille.

## Déroulement d'une exécution

États : *En attente*, *En cours*, *Attend ta réponse*, *Attente de la limite*, *Terminée*, *Échouée*, *Sautée*.

1. L'app crée la conversation, nommée « `<tâche>` · `<date>` », **sans afficher son onglet ni prendre le focus**, puis envoie la consigne.
2. *Action requise* (permission ou question) : *Attend ta réponse*, avec notification système. L'app ne répond pas. L'exécution repart quand l'utilisateur a répondu. Les autres exécutions attendent.
3. Limite d'utilisation atteinte : même attente et même reprise que la file.
4. Fin : la conversation passe *à toi* et n'attend aucune tâche de fond. L'app commit si besoin, enregistre le CR, ferme le terminal et passe à la suite.
5. Échec (dossier introuvable, commit refusé, conversation fermée, erreur) : *Échouée* avec la raison. Les autres projets de la tâche continuent. Pas de nouvel essai automatique.

**Arrêter** ferme la conversation après confirmation ; l'exécution est *Échouée* (« arrêtée par toi »). Si l'app se ferme pendant une exécution, celle-ci est marquée *Échouée* (« app fermée ») au lancement suivant et n'est pas relancée seule.

## Le compte rendu

- L'app demande à Claude de finir par un CR : une première ligne de résumé, puis ce qui a été fait, ce qui a été laissé de côté et pourquoi, et les points à décider.
- Le CR est le **dernier message de Claude** dans la conversation, copié tel quel sans appel à un modèle. L'app y joint les faits qu'elle connaît : tâche, projet, heure, durée, branche, commit, avertissements.
- Il reste lisible même si la conversation est supprimée ; « Discuter » est alors désactivé.

## Vue Tâches planifiées

Une entrée dans la barre latérale, avec le nombre de CR non lus, ouvre une vue en onglet :

- **Tâches** : nom, projets, fréquence, prochaine échéance, dernier résultat, interrupteur, « Lancer maintenant », modifier, supprimer.
- **Comptes rendus** : du plus récent au plus ancien, non lus signalés, filtrables par tâche et par projet. Une exécution en cours, échouée ou sautée y a aussi sa ligne.

Sur un CR ouvert (ce qui le marque lu) :

- **Discuter** : reprend la conversation qui a fait le travail, avec tout son contexte.
- **Voir les changements** (*Modifier le code*) : ouvre la fenêtre *Changements*.
- **Branche traitée** : après une fusion, retire le worktree et garde la branche. Refusé s'il reste du travail non commité.
- **Jeter** : supprime le worktree et la branche, après confirmation.
- **Supprimer** : retire le CR, pas la conversation. Refusé tant que sa branche n'est pas traitée.

Une notification système prévient d'un CR prêt, d'un échec ou d'une attente (même réglage que les autres).

## Données

- **Réglage du module** : `modules.scheduledTasks` dans `config.json`.
- **Tâches, exécutions et CR** : `scheduled-tasks.json` dans le dossier de l'app, à part de `config.json`, pour la même raison que `queues.json`. L'heure de la dernière échéance traitée y est écrite **avant** le lancement, pour ne jamais lancer deux fois.
- Les 200 derniers CR sont conservés ; un CR dont la branche n'est pas traitée n'est jamais effacé.
- Projet supprimé de l'app : retiré de ses tâches. Une tâche sans projet devient inactive.

## Réutilisation

- `src/modules/chantier/queueRunner.ts` : suivi d'une conversation, attente de la limite, reprise. La partie commune est à extraire plutôt qu'à recopier.
- `pty_new_session` (`src-tauri/src/pty.rs`) : worktree et nom existent ; ajouter le mode de permission, `--add-dir` et `--disallowed-tools`.
- `vcs::git::commit` et `dirty_paths` : commit sans push, comparaison avant / après.
- `system_notify.rs` et `KeepAwake` (`src-tauri/src/chantier_queue.rs`).

## À vérifier pendant la réalisation

- **Base du worktree** : `claude --worktree` peut partir de la branche distante par défaut et non du travail local. Le CR doit indiquer la base ; si elle ne convient pas, l'app crée elle-même le worktree.
- **Confiance du dossier** : Claude Code peut demander de faire confiance à un nouveau worktree. L'exécution passerait en *Attend ta réponse* à chaque fois.
- **Mode `auto`** : disponibilité selon le compte et le modèle, et comportement s'il est refusé.

## Tickets

| # | Ticket | Bloqué par |
|---|---|---|
| 01 | ADR, glossaire et feuille de route | none |
| 02 | Modèle : tâches, échéances, rattrapage, transitions (pur, testé) | 01 |
| 03 | Module, réglage, enregistrement, vue et formulaire | 02 |
| 04 | Lancer une exécution *Rapport* sur un projet et enregistrer son CR (« Lancer maintenant ») | 03 |
| 05 | Lecture des CR, non lus, « Discuter », notifications | 04 |
| 06 | Échéances automatiques, rattrapage, une exécution à la fois, PC éveillé | 04 |
| 07 | Plusieurs projets et CR global | 04 |
| 08 | *Modifier le code* : worktree, commit, branche traitée ou jetée | 05 |
| 09 | *Nettoyer sur place* : Corbeille, consignes, contrôle avant / après | 05 |
| 10 | Reprise après la limite d'utilisation | 06 |
| 11 | Modèles de tâches | 07, 08, 09 |

## Hors périmètre (v1)

- Date unique et expressions cron.
- App en arrière-plan, démarrage avec le système, réveil du PC.
- Push, pull request ou fusion automatiques.
- Modifications dans les projets Perforce ou sans gestion de versions.
- Tâche sans Claude (simple commande planifiée).
- Nettoyage des dossiers `.scratch` terminés.
- Exécutions en parallèle, nouvel essai automatique, choix du modèle par tâche.
- Consultation des CR depuis le téléphone.
