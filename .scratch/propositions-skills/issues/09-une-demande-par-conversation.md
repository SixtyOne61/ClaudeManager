# Spec : documenter qu'une conversation ne remonte qu'une demande

Status: resolved

## Pourquoi

La question demande « ce que je t'ai demandé ici » et le contrat n'accepte qu'un verdict. Une longue conversation qui contient plusieurs tâches répétables (une release et une migration, par exemple) n'en remonte donc qu'une, en général la principale. C'est un compromis voulu : un seul verdict garde le contrat et le comptage simples. Mais il n'est écrit nulle part.

## Ce qu'on veut

- Ajouter dans `.scratch/propositions-skills/spec.md` (section « Analyse de fin de conversation » ou « Hors périmètre ») :
  - une conversation donne au plus une occurrence, celle de la demande principale ;
  - remonter plusieurs demandes est hors périmètre pour l'instant.
- Préciser dans la question que, s'il y a plusieurs demandes, le modèle choisit celle qui se prête le mieux à un skill. Cette consigne peut être écrite en même temps que le ticket 05.

## Vérifications

- Relecture de la spec.

## Comments

Fait : spec (« Contrat de réponse » et « Hors périmètre ») et consigne dans la question : « Si je t'ai demandé plusieurs choses, retiens seulement celle qui se prête le mieux à un skill. »
