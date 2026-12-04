# Signature des binaires Windows et macOS

Status: ready-for-human

Spec : [../spec.md](../spec.md)

## Pourquoi humain

Il faut souscrire à un service et fournir une identité. Les tarifs et conditions ci-dessous sont à revérifier au moment de souscrire.

## Options

**Windows** (sans signature : écran SmartScreen « Windows a protégé votre ordinateur »)

- Certificat de signature de code classique (OV) : payant, environ 200 à 400 € par an, clé obligatoirement sur un jeton matériel ou dans le cloud. Ne supprime pas tout de suite l'écran SmartScreen : la réputation se construit avec les téléchargements.
- **Azure Trusted Signing** (Artifact Signing) : environ 10 $ par mois, intégré à `signtool` et aux GitHub Actions. Éligibilité des particuliers limitée selon les pays : à vérifier pour la France.
- **Gratuit pour un projet open source** : SignPath Foundation (certificat offert à des projets open source acceptés), ou certificat « Open Source Code Signing » de Certum (quelques dizaines d'euros par an).
- Microsoft Store : l'inscription développeur individuel est gratuite, et le Store signe le paquet ; demande un paquet MSIX.

**macOS** (sans signature : « Ouvrir quand même » ou `xattr`)

- Seule voie : Apple Developer Program, 99 $ par an, pour un certificat « Developer ID Application » et la notarisation (`notarytool`). Pas d'alternative gratuite.

## Ensuite

Une fois le certificat obtenu, un ticket `ready-for-agent` pour brancher la signature dans `.github/workflows/release.yml` et `tauri.conf.json`, et mettre à jour le README (installation).
