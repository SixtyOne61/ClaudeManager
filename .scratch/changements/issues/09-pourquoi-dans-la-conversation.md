# Pourquoi : retrouver la raison dans la conversation

Status: ready-for-agent
Blocked by: 04

Spec : [../spec.md](../spec.md), « Relecture guidée »

## Ce qu'on veut

- Pour chaque bloc de changements, retrouver l'appel d'outil d'édition qui l'a produit, puis la demande de l'utilisateur et le dernier texte de l'agent écrit avant cet appel.
- Plusieurs appels pour un même bloc : montrer le plus récent, les autres au clic.
- Aucun appel correspondant (shell, code repris ensuite) : montrer la demande du tour seulement, sans deviner. Si le tour est lui-même inconnu, ne rien montrer.
- Affichage discret, déplié au clic, avec un lien qui ramène à ce passage dans la conversation.
- Les textes tapés par l'app (review, analyse de fin) ne sont pas présentés comme une demande de l'utilisateur, comme dans `review/request.rs`.

## Vérifications

- Tests Rust : un appel, plusieurs appels, sous-agent, shell, bloc modifié deux fois.
- À la main sur trois vraies conversations : noter en commentaire la part des blocs qui ont une raison utile.
