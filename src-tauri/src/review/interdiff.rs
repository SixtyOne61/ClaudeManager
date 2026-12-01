//! Comparaison par fichier de deux diffs complets (instantanés `diff-<n>.diff`, voir
//! `vcs::full_diff`) :
//!
//! - à chaque itération de la boucle, on n'envoie au reviewer que ce qui a changé depuis le
//!   dernier diff qu'il a relu ([`compare`]) ;
//! - dans la fenêtre de diff, on signale les fichiers modifiés après son approbation
//!   ([`changed_since`]).

/// Ligne qui ouvre la liste des binaires à la fin d'un diff complet (`vcs::full_diff`).
const BINARIES_MARK: &str = "# Fichiers binaires (non comparés)";

/// Découpe un diff complet par fichier, dans l'ordre : `(chemin, diff du fichier)`. Un fichier
/// commence à une ligne `--- …` suivie d'une ligne `+++ …` ; son chemin est celui du `+++ b/…`
/// (ou du `--- a/…` pour un fichier supprimé). La liste finale des binaires est ignorée.
pub fn split_files(diff: &str) -> Vec<(String, String)> {
    let diff = diff.find(BINARIES_MARK).map_or(diff, |i| &diff[..i]);
    let lines: Vec<&str> = diff.split_inclusive('\n').collect();
    let mut out: Vec<(String, String)> = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let header = lines[i].starts_with("--- ") && lines.get(i + 1).is_some_and(|l| l.starts_with("+++ "));
        if header {
            let path = path_of(lines[i], lines[i + 1]);
            out.push((path, format!("{}{}", lines[i], lines[i + 1])));
            i += 2;
            continue;
        }
        if let Some((_, block)) = out.last_mut() {
            block.push_str(lines[i]);
        }
        i += 1;
    }
    for (_, block) in &mut out {
        let end = block.trim_end().len();
        block.truncate(end);
        block.push('\n');
    }
    out
}

fn path_of(minus: &str, plus: &str) -> String {
    let side = |l: &str, prefix: &str| {
        let p = l[4..].trim_end_matches(['\r', '\n']);
        p.strip_prefix(prefix).map(str::to_string).or_else(|| (p != "/dev/null").then(|| p.to_string()))
    };
    side(plus, "b/").or_else(|| side(minus, "a/")).unwrap_or_default()
}

/// Fichiers binaires listés à la fin d'un diff complet (`# <état> <chemin>`).
pub fn binaries(diff: &str) -> Vec<String> {
    let Some(i) = diff.find(BINARIES_MARK) else { return Vec::new() };
    diff[i + BINARIES_MARK.len()..]
        .lines()
        .filter_map(|l| l.strip_prefix("# ")?.split_once(' ').map(|(_, p)| p.trim().to_string()))
        .collect()
}

/// Ce qui a changé entre deux diffs complets, par fichier.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Interdiff {
    /// Fichiers dont le diff a changé : leur nouveau diff complet.
    pub changed: Vec<(String, String)>,
    /// Fichiers entrés dans le diff : leur diff.
    pub added: Vec<(String, String)>,
    /// Fichiers sortis du diff (modification annulée).
    pub removed: Vec<String>,
    /// Fichiers au diff identique.
    pub unchanged: Vec<String>,
}

impl Interdiff {
    /// Rien n'a changé.
    pub fn is_empty(&self) -> bool {
        self.changed.is_empty() && self.added.is_empty() && self.removed.is_empty()
    }
}

/// Compare le diff `previous` (dernier relu par le reviewer) au diff `current`.
pub fn compare(previous: &str, current: &str) -> Interdiff {
    let before = split_files(previous);
    let mut out = Interdiff::default();
    let after = split_files(current);
    for (path, block) in &after {
        match before.iter().find(|(p, _)| p == path) {
            None => out.added.push((path.clone(), block.clone())),
            Some((_, old)) if old == block => out.unchanged.push(path.clone()),
            Some(_) => out.changed.push((path.clone(), block.clone())),
        }
    }
    out.removed = before.into_iter().map(|(p, _)| p).filter(|p| !after.iter().any(|(q, _)| q == p)).collect();
    out
}

/// Fichiers de `current` (`(chemin, diff)`, les binaires sans diff exclus) dont le diff n'est
/// plus celui de l'instantané `snapshot` : modifiés ou ajoutés depuis.
pub fn changed_since(snapshot: &str, current: &[(String, String)]) -> Vec<String> {
    let before = split_files(snapshot);
    current
        .iter()
        .filter(|(path, diff)| {
            let now = split_files(diff).into_iter().next().map(|(_, b)| b);
            before.iter().find(|(p, _)| p == path).map(|(_, b)| b) != now.as_ref()
        })
        .map(|(p, _)| p.clone())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(path: &str, body: &str) -> String {
        format!("--- a/{path}\n+++ b/{path}\n@@ -1 +1 @@\n{body}\n")
    }

    #[test]
    fn split_by_file_with_added_deleted_and_binaries() {
        let diff = format!(
            "{}--- /dev/null\n+++ b/new.rs\n@@ -0,0 +1 @@\n+n\n--- a/old.rs\n+++ /dev/null\n@@ -1 +0,0 @@\n-o\n\n# Fichiers binaires (non comparés)\n# Modified img.png\n",
            file("a.rs", "-x\n+y")
        );
        let files = split_files(&diff);
        assert_eq!(binaries(&diff), ["img.png"]);
        assert!(binaries("--- a/x\n+++ b/x\n").is_empty());
        let paths: Vec<&str> = files.iter().map(|(p, _)| p.as_str()).collect();
        assert_eq!(paths, ["a.rs", "new.rs", "old.rs"]);
        assert_eq!(files[0].1, file("a.rs", "-x\n+y"));
        assert_eq!(files[2].1, "--- a/old.rs\n+++ /dev/null\n@@ -1 +0,0 @@\n-o\n");
    }

    #[test]
    fn compare_by_file() {
        let previous = format!("{}{}{}", file("a.rs", "+1"), file("b.rs", "+2"), file("gone.rs", "+3"));
        let current = format!("{}{}{}", file("a.rs", "+1"), file("b.rs", "+2 bis"), file("c.rs", "+4"));
        let d = compare(&previous, &current);
        assert_eq!(d.unchanged, ["a.rs"]);
        assert_eq!(d.changed, [("b.rs".to_string(), file("b.rs", "+2 bis"))]);
        assert_eq!(d.added, [("c.rs".to_string(), file("c.rs", "+4"))]);
        assert_eq!(d.removed, ["gone.rs"]);
        assert!(!d.is_empty());
        assert!(compare(&previous, &previous).is_empty());
    }

    #[test]
    fn changed_after_approval() {
        let approved = format!("{}{}", file("a.rs", "+1"), file("b.rs", "+2"));
        let now = vec![("a.rs".to_string(), file("a.rs", "+1")), ("b.rs".to_string(), file("b.rs", "+2 corrigé")), ("c.rs".to_string(), file("c.rs", "+3"))];
        assert_eq!(changed_since(&approved, &now), ["b.rs", "c.rs"]);
        assert!(changed_since(&approved, &now[..1]).is_empty());
    }
}
