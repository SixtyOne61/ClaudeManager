# Lire une conversation en direct

Status: ready-for-agent
Blocked by: 05

Spec : [../spec.md](../spec.md), sections « Périmètre » et « Architecture »

## Ce qu'on veut

- Conversation affichée avec les mêmes composants qu'au PC : Markdown, code coloré, outils regroupés, raisonnement repliable, sous-agents, liste de tâches, pièces jointes.
- Suivi en direct, avec retour en bas de page.
- Longue conversation : la fin d'abord, le reste et les gros résultats d'outils à la demande.
- Lire une conversation fermée ou en veille ne la lance pas.
- Pièces jointes désignées par leur conversation et leur message, jamais par un chemin ; chemins réseau (`\\serveur`) refusés. Aucune n'est servie comme une page : données JSON, ou téléchargement avec CSP `sandbox`. SVG affiché seulement dans une balise `<img>`.
- Liens écrits par l'agent : `http(s)` seulement, avec `noopener noreferrer`.
- Actions propres au PC (ouvrir un dossier, lancer une commande proposée) masquées.

## Vérifications

- La plus longue conversation disponible reste fluide sur Android en 4G.
- Un contenu HTML dans un message, ou un SVG avec script en pièce jointe, n'est jamais exécuté, même ouvert dans un nouvel onglet.
- Une pièce jointe étrangère à la conversation est refusée.
