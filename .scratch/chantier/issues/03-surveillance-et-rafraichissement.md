# Surveillance de `.scratch` et rafraîchissement

Status: ready-for-agent
Blocked by: 02

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Tant qu'une vue Chantier est ouverte, l'app surveille le `.scratch/` du projet (crate `notify`, déjà dans `Cargo.toml`), avec un anti-rebond court, et envoie un évènement qui fait relire et rafraîchir la vue.
- Arrêt de la surveillance à la fermeture du dernier onglet Chantier du projet et quand le module est désactivé.
- Création ou suppression de `.scratch` ou d'un lot prise en compte.
- Aucune écriture dans `.scratch`.

## Vérifications

- `cargo test` si la logique d'anti-rebond est isolable.
- À la main : modifier la ligne `Status:` d'un ticket dans un éditeur → la vue suit en moins d'une seconde ; ajouter un ticket → il apparaît.

## Comments
