# Plusieurs projets et compte rendu global

Status: ready-for-agent
Blocked by: 04

Spec : [../spec.md](../spec.md), « Rapport »

## Ce qu'on veut

- *Un par projet* : une exécution et un CR par projet coché, l'un après l'autre. L'échec d'un projet n'arrête pas les suivants.
- *Un seul, global* : une seule conversation *Hors projet*, qui reçoit la liste des projets et y accède par `--add-dir`. *Rapport* seulement.
- Un dossier introuvable est signalé dans le CR global sans bloquer les autres.
- État git comparé avant et après dans chaque projet git.

## Vérifications

- Tests : ordre, échec au milieu, dossier introuvable, chemins avec espaces.
- À la main : « Résume le travail de la semaine » sur trois projets, dans les deux formes.
