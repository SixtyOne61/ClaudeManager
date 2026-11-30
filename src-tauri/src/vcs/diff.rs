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

/// Remplace l'en-tête d'un diff (tout ce qui précède le premier `@@`) par `--- a/<path>` /
/// `+++ b/<path>`.
pub fn with_header(path: &str, body: &str) -> String {
    let hunks = body.find("\n@@").map(|i| &body[i + 1..]).or_else(|| body.starts_with("@@").then_some(body)).unwrap_or("");
    format!("--- a/{path}\n+++ b/{path}\n{hunks}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn added_file() {
        assert_eq!(added("x.txt", "a\r\nb\n"), "--- /dev/null\n+++ b/x.txt\n@@ -0,0 +1,2 @@\n+a\n+b\n");
        assert_eq!(added("e", ""), "--- /dev/null\n+++ b/e\n");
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
