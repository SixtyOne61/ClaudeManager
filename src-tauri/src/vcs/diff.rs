//! Diffs unifiés fabriqués par l'app : fichier ajouté (nouveau, non suivi) ou supprimé, dont le
//! gestionnaire de versions ne donne pas le diff, et repérage des contenus binaires.

/// Un contenu est binaire s'il contient un octet nul dans ses 8000 premiers octets (même
/// règle que git).
pub fn is_binary(bytes: &[u8]) -> bool {
    bytes.iter().take(8000).any(|&b| b == 0)
}

/// Diff d'un fichier ajouté : tout son contenu en lignes `+`.
pub fn added(path: &str, content: &str) -> String {
    whole(path, content, true)
}

/// Diff d'un fichier supprimé : tout son ancien contenu en lignes `-`.
pub fn deleted(path: &str, content: &str) -> String {
    whole(path, content, false)
}

fn whole(path: &str, content: &str, add: bool) -> String {
    let content = content.replace("\r\n", "\n");
    let lines: Vec<&str> = if content.is_empty() { Vec::new() } else { content.trim_end_matches('\n').split('\n').collect() };
    let n = lines.len();
    let (old, new, range, sign) = if add {
        ("/dev/null".to_string(), format!("b/{path}"), format!("@@ -0,0 +1,{n} @@"), '+')
    } else {
        (format!("a/{path}"), "/dev/null".to_string(), format!("@@ -1,{n} +0,0 @@"), '-')
    };
    let mut s = format!("--- {old}\n+++ {new}\n");
    if n > 0 {
        s.push_str(&range);
        s.push('\n');
        for l in lines {
            s.push(sign);
            s.push_str(l);
            s.push('\n');
        }
    }
    s
}

/// Temps au plus pour comparer deux contenus ; au-delà, le diff est moins fin mais juste.
const DIFF_DEADLINE: std::time::Duration = std::time::Duration::from_secs(2);

/// Numéros (à partir de 0) des lignes retirées de `old` et des lignes ajoutées dans `new`.
pub fn changed_lines(old: &str, new: &str) -> (Vec<usize>, Vec<usize>) {
    let (old, new): (Vec<&str>, Vec<&str>) = (old.lines().collect(), new.lines().collect());
    let ops = similar::capture_diff_slices_deadline(similar::Algorithm::Myers, &old, &new, Some(std::time::Instant::now() + DIFF_DEADLINE));
    let changed = ops.iter().filter(|op| !matches!(op, similar::DiffOp::Equal { .. }));
    changed.fold(Default::default(), |(mut removed, mut added): (Vec<usize>, Vec<usize>), op| {
        removed.extend(op.old_range());
        added.extend(op.new_range());
        (removed, added)
    })
}

/// Diff unifié entre deux contenus (3 lignes de contexte), pour ce que le gestionnaire de versions
/// ne sait pas comparer. `ignore_ws` : lignes qui ne diffèrent que par des blancs vues comme égales,
/// et blocs qui n'ajoutent ou ne retirent que des lignes vides omis (comme git).
pub fn unified(path: &str, old: &str, new: &str, ignore_ws: bool) -> String {
    let lines = |s: &str| s.lines().map(str::to_string).collect::<Vec<_>>();
    let (old, new) = (lines(old), lines(new));
    let keys = |l: &[String]| l.iter().map(|x| if ignore_ws { x.split_whitespace().collect() } else { x.clone() }).collect::<Vec<String>>();
    let ops = similar::capture_diff_slices_deadline(similar::Algorithm::Myers, &keys(&old), &keys(&new), Some(std::time::Instant::now() + DIFF_DEADLINE));
    let mut s = format!("--- a/{path}\n+++ b/{path}\n");
    // Un bloc sans ligne se place après la ligne qui le précède.
    let range = |start: usize, end: usize| format!("{},{}", if start == end { start } else { start + 1 }, end - start);
    for group in similar::group_diff_ops(ops, 3) {
        let (Some(first), Some(last)) = (group.first(), group.last()) else { continue };
        let blank = |l: &[String]| l.iter().all(|x| x.trim().is_empty());
        if ignore_ws && group.iter().all(|op| matches!(op, similar::DiffOp::Equal { .. }) || (blank(&old[op.old_range()]) && blank(&new[op.new_range()]))) {
            continue;
        }
        s.push_str(&format!("@@ -{} +{} @@\n", range(first.old_range().start, last.old_range().end), range(first.new_range().start, last.new_range().end)));
        for op in &group {
            let equal = matches!(op, similar::DiffOp::Equal { .. });
            if !equal {
                old[op.old_range()].iter().for_each(|l| s.push_str(&format!("-{l}\n")));
            }
            let sign = if equal { ' ' } else { '+' };
            new[op.new_range()].iter().for_each(|l| s.push_str(&format!("{sign}{l}\n")));
        }
    }
    s
}

/// Remplace l'en-tête d'un diff (tout ce qui précède le premier `@@`) par `--- a/<path>` /
/// `+++ b/<path>`.
pub fn with_header(path: &str, body: &str) -> String {
    // Sans en-tête (p4), le premier bloc est au tout début : chercher `\n@@` donnerait le deuxième.
    let hunks = if body.starts_with("@@") { body } else { body.find("\n@@").map_or("", |i| &body[i + 1..]) };
    format!("--- a/{path}\n+++ b/{path}\n{hunks}")
}

/// Lignes ajoutées et retirées d'un diff unifié d'un seul fichier.
pub fn count(diff: &str) -> (usize, usize) {
    // Les deux lignes d'en-tête commencent aussi par `-` et `+`.
    let lines = || diff.lines().skip_while(|l| !l.starts_with("@@"));
    (lines().filter(|l| l.starts_with('+')).count(), lines().filter(|l| l.starts_with('-')).count())
}

pub fn has_hunks(diff: &str) -> bool {
    diff.lines().any(|l| l.starts_with("@@"))
}

/// Nombres de lignes d'un bloc `@@ -a[,b] +c[,d] @@` : `(nouveau début, nouveau nombre)`.
fn new_range(header: &str) -> Option<(usize, usize)> {
    let plus = header.split_whitespace().find(|w| w.starts_with('+'))?;
    let mut it = plus[1..].split(',');
    let start = it.next()?.parse().ok()?;
    let count = match it.next() {
        Some(c) => c.parse().ok()?,
        None => 1,
    };
    Some((start, count))
}

/// Le même diff étendu à tout le fichier : un seul bloc, où les lignes hors des blocs d'origine
/// deviennent du contexte. `new_content` est le contenu actuel du fichier ; la numérotation du
/// nouveau fichier est conservée.
pub fn expand_full(path: &str, diff: &str, new_content: &str) -> String {
    let content = new_content.replace("\r\n", "\n");
    let file: Vec<&str> = if content.is_empty() { Vec::new() } else { content.strip_suffix('\n').unwrap_or(&content).split('\n').collect() };
    let mut rows = String::new();
    let (mut old_count, mut new_count) = (0usize, 0usize);
    let mut next = 1usize; // prochaine ligne du nouveau fichier à émettre
    let fill = |rows: &mut String, upto: usize, next: &mut usize, old: &mut usize, new: &mut usize| {
        while *next <= upto {
            let Some(line) = file.get(*next - 1) else { break };
            rows.push(' ');
            rows.push_str(line);
            rows.push('\n');
            *next += 1;
            *old += 1;
            *new += 1;
        }
    };
    let mut in_hunk = false;
    for line in diff.lines() {
        if line.starts_with("@@") {
            let (start, count) = new_range(line).unwrap_or((next, 0));
            // Un bloc sans ligne dans le nouveau fichier se place après la ligne `start`.
            let before = if count == 0 { start } else { start.saturating_sub(1) };
            fill(&mut rows, before, &mut next, &mut old_count, &mut new_count);
            in_hunk = true;
            continue;
        }
        if !in_hunk || line.starts_with('\\') {
            continue;
        }
        match line.as_bytes().first() {
            Some(b'-') => {
                rows.push_str(line);
                rows.push('\n');
                old_count += 1;
            }
            Some(b'+') => {
                rows.push_str(line);
                rows.push('\n');
                next += 1;
                new_count += 1;
            }
            _ => {
                // Contexte : le texte du fichier actuel (le diff peut montrer l'ancien quand
                // les espaces sont ignorés).
                let text = file.get(next - 1).copied().unwrap_or_else(|| line.get(1..).unwrap_or(""));
                rows.push(' ');
                rows.push_str(text);
                rows.push('\n');
                next += 1;
                old_count += 1;
                new_count += 1;
            }
        }
    }
    fill(&mut rows, file.len(), &mut next, &mut old_count, &mut new_count);
    let header = format!("--- a/{path}\n+++ b/{path}\n");
    if rows.is_empty() {
        return header;
    }
    let (os, ns) = (usize::from(old_count > 0), usize::from(new_count > 0));
    format!("{header}@@ -{os},{old_count} +{ns},{new_count} @@\n{rows}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn header_replaced_keeps_every_hunk() {
        let hunks = "@@ -1 +1 @@\n-a\n+b\n@@ -9 +9 @@\n-c\n+d\n";
        let want = format!("--- a/x\n+++ b/x\n{hunks}");
        assert_eq!(with_header("x", hunks), want);
        assert_eq!(with_header("x", &format!("diff --git a/x b/x\n--- a/x\n+++ b/x\n{hunks}")), want);
        assert_eq!(with_header("x", ""), "--- a/x\n+++ b/x\n");
    }

    #[test]
    fn expand_fills_between_hunks() {
        let diff = "--- a/f\n+++ b/f\n@@ -2,3 +2,3 @@\n a\n-b\n+B\n c\n@@ -8 +8 @@\n-x\n+X\n";
        let content = "l1\na\nB\nc\nl5\nl6\nl7\nX\nl9\n";
        let out = expand_full("f", diff, content);
        assert_eq!(
            out,
            "--- a/f\n+++ b/f\n@@ -1,9 +1,9 @@\n l1\n a\n-b\n+B\n c\n l5\n l6\n l7\n-x\n+X\n l9\n"
        );
    }

    #[test]
    fn expand_pure_deletion_and_empty_diff() {
        // Suppression pure : le bloc se place après la ligne 1 du nouveau fichier.
        let diff = "@@ -2 +1,0 @@\n-b\n";
        assert_eq!(expand_full("f", diff, "a\nc\n"), "--- a/f\n+++ b/f\n@@ -1,3 +1,2 @@\n a\n-b\n c\n");
        assert_eq!(expand_full("f", "", "a\nb\n"), "--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n a\n b\n");
        assert_eq!(expand_full("f", "", ""), "--- a/f\n+++ b/f\n");
    }

    #[test]
    fn hunks_detected() {
        assert!(has_hunks("--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a\n+b\n"));
        assert!(!has_hunks("--- a/f\n+++ b/f\n"));
    }

    #[test]
    fn added_file() {
        assert_eq!(added("x.txt", "a\r\nb\n"), "--- /dev/null\n+++ b/x.txt\n@@ -0,0 +1,2 @@\n+a\n+b\n");
        assert_eq!(added("e", ""), "--- /dev/null\n+++ b/e\n");
    }

    #[test]
    fn unified_between_contents() {
        let old = "a\nb\nc\nd\ne\nf\ng\nh\ni\n";
        let out = unified("f", old, &old.replace("b\n", "B\n").replace("i\n", "i\nj\n"), false);
        assert_eq!(out, "--- a/f\n+++ b/f\n@@ -1,5 +1,5 @@\n a\n-b\n+B\n c\n d\n e\n@@ -7,3 +7,4 @@\n g\n h\n i\n+j\n");
        assert_eq!(unified("f", "", "x\n", false), "--- a/f\n+++ b/f\n@@ -0,0 +1,1 @@\n+x\n");
        assert!(!has_hunks(&unified("f", "a\r\nb\r\n", "a\nb\n", false)));
        assert!(has_hunks(&unified("f", "a b\n", "a  b\n", false)));
        assert!(!has_hunks(&unified("f", "a b\n", "a  b\n", true)));
        assert!(!has_hunks(&unified("f", "a\nb\n", "a\n\nb\n", true)));
        assert!(has_hunks(&unified("f", "a\nb\n", "a\n\nc\nb\n", true)));
    }

    #[test]
    fn counts_lines() {
        assert_eq!(count(&unified("f", "a\n-- x\n", "a\n++ y\nz\n", false)), (2, 1));
        assert_eq!(count(&added("f", "a\nb\n")), (2, 0));
        assert_eq!(count("--- a/f\n+++ b/f\n"), (0, 0));
    }

    #[test]
    fn deleted_file() {
        assert_eq!(deleted("x", "a"), "--- a/x\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-a\n");
    }

    #[test]
    fn binary() {
        assert!(is_binary(b"ab\0c"));
        assert!(!is_binary("é".as_bytes()));
    }

    #[test]
    fn header_replaced() {
        let body = "==== //d/x#1 - C:\\x ====\n@@ -1 +1 @@\n-a\n+b\n";
        assert_eq!(with_header("x", body), "--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n");
        assert_eq!(with_header("x", "==== identical ====\n"), "--- a/x\n+++ b/x\n");
    }
}
