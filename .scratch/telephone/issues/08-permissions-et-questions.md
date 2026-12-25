# Cartes de permission et de questions sur le téléphone

Status: ready-for-agent
Blocked by: 07

Spec : [../spec.md](../spec.md), section « Répondre et débloquer »

## Ce qu'on veut

- Carte de permission : ce qui est demandé (commande, différence de code, URL, outil MCP) et les options exactes lues au PC.
- Carte de questions : choix unique, multiple et « Autre réponse ».
- Cartes de confirmation (« Switch model? », menu de la limite d'utilisation), comme au PC.
- **Identifiant de demande** créé par le PC, renouvelé à chaque hook `PermissionRequest` et à chaque changement de boîte, contenu (`details`) compris. `sameBox` compare déjà `details` (correctif fait au PC).
- La réponse porte cet identifiant et le **libellé** de l'option, pas seulement son rang. Juste avant de taper, la fenêtre relit l'écran et vérifie identifiant, contenu et libellé. La relecture existe déjà au PC (`answerPermissionWatch`) : la réutiliser.
- Le contenu vient du hook et les options de l'écran : s'ils ne parlent pas de la même demande, aucune option n'est proposée et la carte renvoie à l'écran du terminal (au PC, `requestMatchesBox` fait afficher le contenu de la boîte).
- Longues commandes avec retour à la ligne. Contenu coupé ou à faire défiler signalé à côté des boutons. Caractères invisibles ou de sens d'écriture rendus visibles.
- Déjà répondue ou remplacée : rien n'est tapé, et le téléphone montre l'état actuel.
- Aucune option choisie d'avance, et boutons assez espacés pour éviter un appui par erreur.
- Répondue d'un côté, la carte disparaît de l'autre.

## Vérifications

- Tests : deux Bash successifs aux mêmes options, réponse retardée → rien n'est tapé ; contenu du hook différent de la boîte.
- Tests : réponse à une demande périmée, double appui, réponses simultanées PC et téléphone.
- À la main, fenêtre réduite et session verrouillée : Bash, Edit, WebFetch, outil MCP, question multiple.
