# Chantier : la reprise après limite d'usage envoie le message sans lire l'écran

Status: needs-triage
Catégorie: bug — Gravité: moyenne — CONFIRMÉ (chemin), PLAUSIBLE (effet)
Lignes supprimables: 0

## Constat
`src/modules/chantier/queueRunner.ts:518-532` : `screens.get(id)` n'existe que si une TerminalView est montée. Pour un reviewer lancé sans onglet, `read` est undefined → `box = null` → `sendMessage` part directement. L'en-tête (l.16-17) promet « jamais à l'aveugle ». `parseConfirmPrompt` exige aussi le pied « Enter to confirm ».

Second point (PLAUSIBLE) : `resumeAfterLimit` attend `api.usageLimits()` puis dispatch `limitRetry` sans revérifier le statut ; le reducer (queue.ts) accepte `limitRetry` depuis `running` → `RESUME_MESSAGE` tapé plus tard dans une conversation qui travaille.

## Piste
Sans lecteur d'écran : pause `limitMenu` au lieu d'envoyer. Revérifier `status.kind === "waitingLimit"` après l'await ; n'accepter `limitRetry` que depuis `waitingLimit`.
