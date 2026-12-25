//! Secours « Demander à Claude » : une conversation cherche les commandes de vérification du
//! projet, sur un clic seulement car elle consomme des jetons (déroulé : `searchChecks` dans
//! src/checks.ts). Elle termine par un bloc JSON délimité, lu dans le `.jsonl` comme le résumé de
//! passation (handoff.rs) ; ce qu'il contient est proposé, jamais lancé sans validation.

use super::detect::{self, normal_dir};
use super::drift::Drift;
use super::{launchable, Check, ProjectChecks};
use serde_json::Value;
use std::path::Path;

const OPEN: &str = "<project-checks>";
const CLOSE: &str = "</project-checks>";
/// Commandes proposées au plus.
const MAX_ITEMS: usize = 8;

pub const PROMPT: &str = r#"Cherche les commandes qui vérifient ce projet : tests, compilation, contrôle de types, lint. Claude Manager, l'application où tourne cette conversation, les proposera à l'utilisateur pour les lancer elle-même quand du code change.

Lis seulement les fichiers utiles (README, configuration de build, intégration continue). Ne modifie aucun fichier et ne lance pas ces commandes.

Ne retiens que des commandes qui vérifient tout le projet, se terminent seules et ne publient, n'installent ni ne suppriment rien : pas de serveur ni de mode « watch ».

Termine ta réponse par ce bloc, avec une entrée par commande, la plus rapide d'abord :

<project-checks>
[{"command": "ctest --test-dir build", "dir": "", "patterns": ["*.cpp", "*.h"]}]
</project-checks>

- `command` : la commande, sur une ligne, sans `cd`.
- `dir` : le dossier où la lancer, relatif à la racine du projet (vide : la racine).
- `patterns` : les fichiers dont la modification la déclenche, un motif simple par entrée, sans accolades ni espaces.

Si tu n'en trouves aucune, mets une liste vide : []"#;

fn entry(v: &Value) -> Option<Check> {
    let command = v["command"].as_str()?.trim();
    let dir = match &v["dir"] {
        Value::Null => "",
        d => d.as_str()?,
    };
    // Dans les réglages, les motifs sont séparés par des espaces ou des virgules.
    let valid = |p: &&str| !p.is_empty() && !p.contains(|c: char| c.is_whitespace() || ",;{}".contains(c));
    let patterns: Vec<String> = v["patterns"].as_array()?.iter().filter_map(Value::as_str).map(str::trim).filter(valid).map(str::to_string).collect();
    let complete = !command.is_empty() && !command.contains(char::is_control) && !patterns.is_empty();
    complete.then(|| Check { command: command.into(), dir: dir.trim().into(), patterns, ..Default::default() })
}

/// Commandes du dernier bloc de `reply`. Une entrée incomplète est écartée. `None` : bloc absent,
/// illisible, ou sans aucune entrée complète.
pub fn parse(reply: &str) -> Option<Vec<Check>> {
    let (_, rest) = reply.rsplit_once(OPEN)?;
    let (block, _) = rest.split_once(CLOSE)?;
    // Parfois entouré d'un bloc de code Markdown.
    let block = block.trim().trim_start_matches("```json").trim_matches('`').trim();
    let list: Vec<Value> = serde_json::from_str(block).ok()?;
    let checks: Vec<Check> = list.iter().filter_map(entry).collect();
    (list.is_empty() || !checks.is_empty()).then_some(checks)
}

/// Commandes trouvées à proposer : lançables, sans danger (mêmes refus que la détection) et
/// absentes de la liste.
pub fn proposals(project: &Path, found: Vec<Check>, checks: &ProjectChecks) -> Vec<Drift> {
    let mut out: Vec<Drift> = Vec::new();
    for mut c in found {
        // Un dossier absolu ou qui remonte n'est pas « lançable » : vérifié avant de le simplifier.
        if !launchable(project, &c) {
            continue;
        }
        c.dir = normal_dir(&c.dir);
        c.scripts = detect::scripts(project, &c.dir, &c.command);
        let drift = Drift::new(c);
        let twice = out.iter().any(|d| d.key == drift.key);
        if !twice && drift.after.as_ref().is_some_and(detect::is_safe) && drift.pending(checks, true) {
            out.push(drift);
        }
    }
    out.truncate(MAX_ITEMS);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn commands(reply: &str) -> Option<Vec<String>> {
        parse(reply).map(|l| l.into_iter().map(|c| c.command).collect())
    }

    #[test]
    fn reads_the_last_block() {
        let list = parse("Voici.\n<project-checks>\n```json\n[{\"command\": \" ctest \", \"dir\": \"build\", \"patterns\": [\"*.cpp\", \"*.{h,hpp}\"]}]\n```\n</project-checks>\nFin.").unwrap();
        assert_eq!(list, [Check { command: "ctest".into(), dir: "build".into(), patterns: vec!["*.cpp".into()], ..Default::default() }]);
        assert_eq!(commands(PROMPT), Some(vec!["ctest --test-dir build".into()]));
        assert_eq!(commands("<project-checks>[]</project-checks>"), Some(vec![]));
        // Une réponse ne peut pas se déclarer validée.
        assert!(!parse(r#"<project-checks>[{"command": "x", "patterns": ["*.c"], "validated": true}]</project-checks>"#).unwrap()[0].validated);
    }

    #[test]
    fn missing_or_unreadable_block() {
        for reply in ["", "Aucun bloc : npm test", "<project-checks>[{\"command\": \"x\"", "<project-checks>[{\"command\": </project-checks>", "<project-checks>{}</project-checks>"] {
            assert_eq!(commands(reply), None, "{reply}");
        }
    }

    #[test]
    fn incomplete_entries_are_left_out() {
        let block = |list: &str| commands(&format!("<project-checks>{list}</project-checks>"));
        let good = r#"{"command": "make test", "patterns": ["*.c"]}"#;
        assert_eq!(block(&format!(r#"[{good}, {{"command": "a"}}, {{"patterns": ["*.c"]}}, {{"command": "b\nc", "patterns": ["*.c"]}}, {{"command": "d", "dir": 3, "patterns": ["*.c"]}}, 4]"#)), Some(vec!["make test".into()]));
        assert_eq!(block(r#"[{"command": "a", "patterns": []}]"#), None);
    }

    #[test]
    fn only_safe_runnable_and_unknown_commands_are_proposed() {
        let tmp = detect::test_project(&[("package.json", r#"{"scripts": {"envoi": "npm publish", "essais": "node essais.js"}}"#)]);
        let c = |command: &str, dir: &str| Check { command: command.into(), dir: dir.into(), patterns: vec!["*.js".into()], ..Default::default() };
        let known = ProjectChecks { items: vec![c("git --version", "")], ..Default::default() };
        // `git` figure dans les mots refusés : `sh` et `cmd` servent de programmes présents.
        let shell = if cfg!(windows) { "cmd /c ver" } else { "sh -c true" };
        let found = vec![c(shell, "."), c(shell, ""), c("git --version", ""), c("programme-introuvable-xyz", ""), c(shell, ".."), c(shell, "absent"), c("echo ok && rm -rf x", "")];
        let list = proposals(tmp.path(), found, &known);
        assert_eq!(list.iter().map(|d| d.after.as_ref().unwrap().command.as_str()).collect::<Vec<_>>(), [shell]);
        // Le corps du script compte, pas seulement la commande.
        let safe = |command: &str| detect::is_safe(&Check { scripts: detect::scripts(tmp.path(), "", command), ..c(command, "") });
        assert!(safe("npm run essais") && !safe("npm run envoi"));
    }
}
