# Pitch : moins de faux positifs, pas de ping-pong, au plus 10 remarques

Status: resolved
Blocked by: 12

## Pourquoi

Le premier risque d'une review par IA, ce sont les **faux positifs** : des remarques spéculatives que l'auteur « corrige » quand même. Le second, c'est le **ping-pong** : un point rejeté par l'auteur revient sous une autre forme, ou l'un des deux cède trop vite. Le pitch par défaut (`DEFAULT_PITCH`, `src-tauri/src/review/mod.rs`) et le message à l'auteur (`author_message`, `exchange.rs`) ne cadrent ni l'un ni l'autre.

## Ce qu'on veut

- **Pitch par défaut du reviewer**, à ajouter :
  - « Avant de signaler un bug, vérifie-le en lisant le code concerné (appelants, types, tests). N'affirme rien que tu n'as pas vérifié. »
  - « `blocking` est réservé aux bugs, aux pertes de données, aux failles et aux écarts avec la demande, jamais au style. »
  - « Aucune remarque est une réponse valable. »
  - « **Au plus 10 remarques** par passage, classées de la plus grave à la moins grave. »
- **Contrat (`CONTRACT`) :** rappeler le plafond de 10. Côté app, `apply_verdict` ne garde que les 10 premières remarques, en gardant les `blocking` en priorité.
- **Suite au reviewer (`reviewer_followup`) :** ajouter « Ne rouvre pas un point que tu as déjà résolu. Maintiens une remarque seulement si l'argument de l'auteur est faux, et dis pourquoi. »
- **Message à l'auteur (`author_message`) :** remplacer « corrige si tu es d'accord, sinon explique pourquoi » par une consigne qui autorise clairement le refus : « Tu n'es pas obligé d'accepter : si une remarque est fausse ou hors sujet, ne change rien et explique pourquoi. »
- **Un pitch modifié par l'utilisateur** n'est pas réécrit. Seul le défaut change (« Rétablir le défaut » donne le nouveau).

## Vérifications

- Tests :
  - le pitch par défaut contient les nouvelles consignes ;
  - `apply_verdict` avec 12 remarques → 10 fils, les `blocking` gardés ;
  - `author_message` contient la consigne de refus.
- `cargo test`.
