# Guide Tailscale et lien HTTPS

Status: ready-for-agent
Blocked by: 02

Spec : [../spec.md](../spec.md), section « Tailscale »

## Ce qu'on veut

- Les réglages du module montrent où on en est : absent, déconnecté, HTTPS non activé, prêt, lien actif. Chaque état donne la prochaine étape.
- **Activer le lien** : avertissement sur les noms rendus publics, puis activation après le clic. L'adresse obtenue sert au QR code du ticket 03.
- Accès réservé au réseau Tailscale : jamais d'exposition publique (Funnel).
- **Le lien ne survit pas à l'app** : session `tailscale serve` en avant-plan, ou retrait à la fermeture et nettoyage au démarrage.
- Toute requête portant `Tailscale-Funnel-Request` est refusée, et l'app signale que Funnel est actif sur ce port.
- **Adresse non partagée** : la webapp occupe seule son port HTTPS, à la racine. Un autre chemin déjà publié dessus : activation refusée. D'autres ports publiés sur ce PC : avertissement, car les cookies ne sont pas séparés par port.
- Désactiver le module retire le lien créé par l'app, et lui seul. Un lien déjà présent sur la même adresse n'est pas écrasé.

## Vérifications

- Tests de lecture de l'état sur des sorties réelles de `tailscale`.
- App tuée de force : le lien ne mène plus à rien, ou est retiré au lancement suivant.
- À la main : parcours complet depuis un PC sans Tailscale, jusqu'à la page ouverte en 4G.
