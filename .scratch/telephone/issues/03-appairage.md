# Appairer et révoquer un téléphone

Status: ready-for-agent
Blocked by: 02, 04

Spec : [../spec.md](../spec.md), section « Sécurité »

## Ce qu'on veut

- Bouton **Appairer un téléphone** : QR code à usage unique, valable 5 minutes au plus, un seul actif à la fois, annulé à la fermeture de la fenêtre.
- Code d'au moins 128 bits, placé dans le fragment (`#`) de l'adresse, effacé aussitôt lu, consommé par un POST de façon atomique, avec un nombre d'essais limité.
- **Confirmation au PC** : l'appareil et son compte Tailscale s'affichent, et l'appairage n'est actif qu'après le clic.
- **Compte Tailscale** relevé à l'appairage (`Tailscale-User-Login`) et vérifié à chaque requête. Un appareil étiqueté (« tagged ») n'a pas de compte : refusé, avec une explication.
- Jeton de 256 bits aléatoires, dans un cookie `__Host-`, `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`. Le PC n'en garde qu'une empreinte.
- **iPhone** : l'installation précède l'appairage, fait dans la webapp installée (caméra ou code saisi). Un code saisi, plus court, a une limite d'essais stricte. Jamais de jeton durable dans une adresse ni dans le manifeste.
- L'écran d'appairage rappelle qu'un verrouillage du téléphone est nécessaire, et comment le retirer depuis la console Tailscale en cas de vol. Même aide dans les réglages.
- Liste des téléphones appairés : nom modifiable, date d'appairage, dernière utilisation, **Révoquer**.
- Expiration après 30 jours sans utilisation.
- Téléphone révoqué ou expiré : la webapp efface ses données locales et son abonnement aux notifications, puis affiche comment l'appairer de nouveau.

## Vérifications

- Tests : code réutilisé, code expiré, jeton révoqué, jeton inutilisé depuis 30 jours, compte Tailscale différent ou absent, deux téléphones avec le même code, appairage non confirmé au PC.
- Sur un iPhone : installation, appairage, fermeture puis réouverture.
- Révoquer pendant que la webapp est ouverte coupe la connexion aussitôt.
