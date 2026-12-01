# Rattachement : nom déjà pris, conversation terminée deux fois, chaînes de hand-off

Status: resolved

## Pourquoi

Trois trous dans `record` (`src-tauri/src/skills.rs`). Ils créent des propositions en double ou gonflent les compteurs :

1. **Nom déjà pris.** Un `nouveau` dont le `nom` est celui d'un skill ou d'une commande déjà disponible crée une proposition pour une tâche déjà outillée. Le prompt l'interdit depuis la 0.14.0, mais rien ne le vérifie côté code.
2. **Conversation terminée deux fois.** La déduplication par `session_id` ne s'applique qu'à `existant`. Deux verdicts `nouveau` pour la même conversation créent deux propositions.
3. **Chaînes de hand-off.** Une conversation et sa suite (hand-off) traitent la même demande, mais comptent pour deux occurrences, car les `session_id` diffèrent.

## Ce qu'on veut

1. **Nom déjà pris :** si `nouveau.nom` est égal, sans tenir compte de la casse, au nom d'un skill ou d'une commande disponible pour ce dossier (même liste que pour le prompt), le verdict est traité comme `aucun`.
2. **Même conversation :** si la conversation a déjà une occurrence dans une proposition en attente, un nouveau verdict la **remplace** au lieu de s'ajouter :
   - l'ancienne occurrence est retirée ;
   - une proposition en attente qui n'a plus d'occurrence disparaît.
3. **Hand-off :** la clé de déduplication est la **racine de la chaîne** (`handoff::parent_of` remonté jusqu'au bout) plutôt que le `session_id`.
   - L'occurrence garde le `session_id` réel, pour l'affichage.
   - On ajoute un champ `chain` (la racine), qui sert à dédupliquer. Une occurrence d'un ancien fichier sans `chain` utilise son `session_id`.

## Vérifications

- Tests de `skills.rs` :
  - `nouveau` avec un nom existant → rien ;
  - deux `nouveau` pour la même conversation → une proposition ;
  - parente et suite → une occurrence ;
  - ancien fichier sans `chain` → toujours lisible.
- `cargo test`.

## Comments

Fait : `screen` traite un `nouveau` au nom déjà pris comme `aucun` (casse ignorée ; le nom court d'un skill de plugin `plugin:nom` compte aussi). `record` prend la racine de chaîne (`handoff::chain_root`) et remplace l'occurrence précédente de la chaîne dans toute proposition en attente, puis retire les propositions vidées. Un verdict `aucun` ou un rattachement à une proposition refusée/créée ne retire pas l'ancienne occurrence. Champ `chain` ajouté à `Occurrence` (vide dans un ancien fichier : clé = `session_id`). Tests : `screens_unsure_or_taken_new`, `same_conversation_replaces_its_occurrence`, `handoff_chain_counts_once`, `old_file_without_chain_is_readable`, `chain_root_follows_parents` (handoff.rs).
