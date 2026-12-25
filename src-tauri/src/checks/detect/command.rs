//! Lecture d'une ligne de shell (Bash ou PowerShell) : découpage en commandes simples, chacune
//! avec son dossier ([`lines`]), puis reconnaissance des commandes de vérification
//! ([`recognize`]). Liste fermée : une commande, une option ou un argument inconnu n'est pas une
//! vérification (« en cas de doute, ne pas proposer »).

use std::collections::BTreeSet;

/// Commande simple, sans redirection ni suite du tube.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Line {
    pub words: Vec<String>,
    /// Dossier où elle est lancée, séparateurs `/`.
    pub dir: String,
}

#[derive(Debug, PartialEq)]
enum Tok {
    Word(String),
    /// `&&`, `||`, `;`, `&` ou fin de ligne.
    Next,
    Pipe,
    Open,
    Close,
}

/// Découpe `text`. `None` : guillemet ou substitution jamais refermés.
fn tokens(text: &str, powershell: bool) -> Option<Vec<Tok>> {
    let c: Vec<char> = text.replace("\r\n", "\n").chars().collect();
    let mut out = Vec::new();
    let mut word: Option<String> = None;
    // Le prochain mot est le fichier d'une redirection.
    let mut skip = false;
    // Fins de heredoc attendues après la ligne en cours.
    let mut heredocs: Vec<String> = Vec::new();
    let mut i = 0;
    fn flush(word: &mut Option<String>, skip: &mut bool, out: &mut Vec<Tok>) {
        if let Some(w) = word.take() {
            if !std::mem::take(skip) {
                out.push(Tok::Word(w));
            }
        }
    }
    while i < c.len() {
        let next = c.get(i + 1).copied();
        match c[i] {
            // Ligne continuée.
            '\\' if !powershell && next == Some('\n') => i += 1,
            '`' if powershell && next == Some('\n') => i += 1,
            '\\' if !powershell && next.is_some() => {
                word.get_or_insert_default().extend(['\\', next.unwrap()]);
                i += 1;
            }
            q @ ('\'' | '"') => {
                let w = word.get_or_insert_default();
                i += 1;
                while *c.get(i)? != q {
                    if q == '"' && !powershell && c[i] == '\\' && matches!(c.get(i + 1), Some('"' | '\\')) {
                        i += 1;
                    }
                    w.push(c[i]);
                    i += 1;
                }
            }
            // Substitution : gardée dans le mot, qui sera refusé.
            '`' if !powershell => {
                let w = word.get_or_insert_default();
                w.push('`');
                i += 1;
                while *c.get(i)? != '`' {
                    i += 1;
                }
            }
            '$' if next == Some('(') => {
                word.get_or_insert_default().push('$');
                let mut depth = 0;
                loop {
                    i += 1;
                    match *c.get(i)? {
                        '(' => depth += 1,
                        ')' => depth -= 1,
                        _ => {}
                    }
                    if depth == 0 {
                        break;
                    }
                }
            }
            '#' if word.is_none() => {
                while next_is_not_newline(&c, i) {
                    i += 1;
                }
            }
            '<' if !powershell && next == Some('<') && c.get(i + 2) != Some(&'<') => {
                flush(&mut word, &mut skip, &mut out);
                i += 2;
                while matches!(c.get(i), Some('-' | ' ')) {
                    i += 1;
                }
                let mut end = String::new();
                while let Some(&x) = c.get(i).filter(|x| !x.is_whitespace() && !";|&)<>".contains(**x)) {
                    if !matches!(x, '\'' | '"' | '\\') {
                        end.push(x);
                    }
                    i += 1;
                }
                heredocs.push(end);
                continue;
            }
            '>' | '<' => {
                // Descripteur collé (`2>`, `*>`).
                if word.as_deref().is_some_and(|w| w == "*" || w.chars().all(|d| d.is_ascii_digit())) {
                    word = None;
                }
                flush(&mut word, &mut skip, &mut out);
                while matches!(c.get(i + 1), Some('>' | '<' | '|')) {
                    i += 1;
                }
                if c.get(i + 1) == Some(&'&') {
                    i += 1;
                    while c.get(i + 1).is_some_and(|d| d.is_ascii_digit() || *d == '-') {
                        i += 1;
                    }
                } else {
                    skip = true;
                }
            }
            // `&> fichier`.
            '&' if next == Some('>') => {}
            '&' | '|' | ';' | '\n' | '(' | ')' => {
                flush(&mut word, &mut skip, &mut out);
                skip = false;
                let double = next == Some(c[i]) && matches!(c[i], '&' | '|');
                out.push(match c[i] {
                    '|' if !double => Tok::Pipe,
                    '(' => Tok::Open,
                    ')' => Tok::Close,
                    _ => Tok::Next,
                });
                if double {
                    i += 1;
                }
                if c[i] == '\n' {
                    for end in heredocs.drain(..) {
                        // Saute les lignes jusqu'à la fin annoncée.
                        loop {
                            let stop = c[i + 1..].iter().position(|x| *x == '\n').map_or(c.len(), |n| i + 1 + n);
                            let line: String = c[i + 1..stop].iter().collect();
                            i = stop;
                            if line.trim() == end {
                                break;
                            }
                            if stop == c.len() {
                                return None;
                            }
                        }
                        if i == c.len() {
                            return Some(out);
                        }
                    }
                }
            }
            x if x.is_whitespace() => flush(&mut word, &mut skip, &mut out),
            x => word.get_or_insert_default().push(x),
        }
        i += 1;
    }
    flush(&mut word, &mut skip, &mut out);
    Some(out)
}

fn next_is_not_newline(c: &[char], i: usize) -> bool {
    c.get(i + 1).is_some_and(|x| *x != '\n')
}

/// `dir` puis `cd arg`, chemin simplifié. `None` : dossier inconnu (variable, `~`…).
fn join(dir: &str, arg: &str) -> Option<String> {
    let arg = arg.replace('\\', "/");
    if arg.is_empty() || arg == "-" || arg.contains(['$', '%', '~', '*', '`']) {
        return None;
    }
    let b = arg.as_bytes();
    let has_drive = |b: &[u8]| b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':';
    let full = if has_drive(b) {
        arg
    } else if has_drive(dir.as_bytes()) && b.len() >= 2 && b[0] == b'/' && b[1].is_ascii_alphabetic() && b.get(2).is_none_or(|x| *x == b'/') {
        // Git Bash : `/c/Users` pour `C:/Users`.
        format!("{}:{}", (b[1] as char).to_ascii_uppercase(), &arg[2..])
    } else if arg.starts_with('/') {
        arg
    } else {
        format!("{dir}/{arg}")
    };
    let root = if full.starts_with('/') { "/" } else { "" };
    let mut parts: Vec<&str> = Vec::new();
    for p in full.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            p => parts.push(p),
        }
    }
    Some(format!("{root}{}", parts.join("/")))
}

/// Commandes simples de `text`, lancé dans `cwd`. Suit les `cd` ; une commande dont le dossier
/// est inconnu est écartée, comme la suite d'un tube.
pub fn lines(text: &str, cwd: &str, powershell: bool) -> Vec<Line> {
    let Some(mut toks) = tokens(text, powershell) else { return Vec::new() };
    toks.push(Tok::Next);
    let mut dir = Some(cwd.replace('\\', "/"));
    let mut stack = Vec::new();
    let mut words: Vec<String> = Vec::new();
    let mut piped = false;
    let mut out = Vec::new();
    for t in toks {
        if let Tok::Word(w) = t {
            words.push(w);
            continue;
        }
        let words = strip_wrappers(std::mem::take(&mut words));
        if let Some(program) = words.first().filter(|_| !piped) {
            if ["cd", "chdir", "pushd", "sl", "set-location", "push-location"].contains(&program.to_lowercase().as_str()) {
                let target = words[1..].iter().rfind(|w| !w.starts_with('-') && !w.eq_ignore_ascii_case("/d"));
                dir = dir.and_then(|d| join(&d, target?));
            } else if ["popd", "pop-location"].contains(&program.to_lowercase().as_str()) {
                dir = None;
            } else if let Some(d) = &dir {
                out.push(Line { words, dir: d.clone() });
            }
        }
        match t {
            Tok::Pipe => piped = true,
            Tok::Next => piped = false,
            Tok::Open => {
                stack.push(dir.clone());
                piped = false;
            }
            Tok::Close => {
                if let Some(d) = stack.pop() {
                    dir = d;
                }
            }
            Tok::Word(_) => {}
        }
    }
    out
}

/// Retire `time` et `timeout 120` devant une commande.
fn strip_wrappers(mut words: Vec<String>) -> Vec<String> {
    loop {
        match words.first().map(String::as_str) {
            Some("time") => {
                words.remove(0);
            }
            Some("timeout") => match words.iter().skip(1).position(|w| !w.starts_with('-')) {
                Some(n) => {
                    words.drain(..n + 2);
                }
                None => return words,
            },
            _ => return words,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Kind {
    /// Script de `package.json`.
    Script(String),
    /// Outil de `node_modules`, et le paquet qui l'apporte.
    Node(&'static str),
    Cargo,
    Go,
    Python,
    /// Cible de `Makefile`.
    Make(String),
}

/// Vérification reconnue.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cmd {
    pub command: String,
    pub kind: Kind,
    /// Dossier donné par une option (`--manifest-path`), relatif à celui de la commande.
    pub dir: String,
    /// Ce qu'elle vérifie, sans ses options : deux commandes de mêmes clés font double emploi.
    /// Vide pour un script ou une cible, à lire dans leur fichier.
    pub keys: BTreeSet<String>,
}

pub fn keys(list: &[&str]) -> BTreeSet<String> {
    list.iter().map(|k| k.to_string()).collect()
}

fn cmd(command: String, kind: Kind, keys: BTreeSet<String>) -> Option<Cmd> {
    Some(Cmd { command, kind, dir: String::new(), keys })
}

/// Nom de script ou de cible qui annonce une vérification.
pub fn is_check_name(name: &str) -> bool {
    const YES: [&str; 11] = ["test", "tests", "check", "checks", "lint", "typecheck", "types", "tsc", "knip", "verify", "validate"];
    const NO: [&str; 24] = [
        "dev", "watch", "serve", "start", "ui", "open", "debug", "fix", "write", "update", "format", "deploy", "publish", "release", "install", "clean", "push", "setup",
        "e2e", "bench", "only", "staged", "changed", "version",
    ];
    let name = name.to_lowercase();
    let mut parts = name.split([':', '-', '_', '.', '/']);
    name == "build" || (parts.clone().any(|p| YES.contains(&p)) && !parts.any(|p| NO.contains(&p)))
}

/// Options sans effet sur ce qui est vérifié : retirées, pour regrouper.
fn strip_cosmetic(args: &[String]) -> Vec<&str> {
    const FLAGS: [&str; 14] = [
        "-q", "--quiet", "-s", "--silent", "-v", "-vv", "--verbose", "--nocapture", "--show-output", "--color", "--no-color", "--pretty", "--passWithNoTests", "--tb=short",
    ];
    const VALUED: [&str; 3] = ["--reporter", "--message-format", "--color"];
    let mut out = Vec::new();
    let mut it = args.iter().map(String::as_str).peekable();
    while let Some(a) = it.next() {
        if VALUED.contains(&a) && it.peek().is_some_and(|v| !v.starts_with('-')) {
            it.next();
        } else if !FLAGS.contains(&a) && !VALUED.iter().any(|v| a.strip_prefix(v).is_some_and(|r| r.starts_with('='))) {
            out.push(a);
        }
    }
    if out.last() == Some(&"--") {
        out.pop();
    }
    out
}

/// Script de `package.json` que lance `words` : `(gestionnaire, nom, arguments en plus)`.
/// `direct` : `yarn build` et `pnpm build` valent `run build` pour ce nom.
pub fn script_ref<'a>(words: &[&'a str], direct: impl Fn(&str) -> bool) -> Option<(&'a str, &'a str, bool)> {
    let (&pm, rest) = words.split_first()?;
    if !["npm", "pnpm", "yarn", "bun"].contains(&pm) {
        return None;
    }
    let (name, extra) = match *rest {
        ["run" | "run-script", name, ref extra @ ..] => (name, extra),
        // `bun test` est son propre lanceur de tests.
        ["test" | "t" | "tst", ref extra @ ..] if pm != "bun" => ("test", extra),
        [name, ref extra @ ..] if ["pnpm", "yarn"].contains(&pm) && direct(name) => (name, extra),
        _ => return None,
    };
    Some((pm, name, !extra.is_empty()))
}

pub fn script_command(pm: &str, name: &str) -> String {
    if name == "test" && pm != "bun" { format!("{pm} test") } else { format!("{pm} run {name}") }
}

/// Outil de `node_modules`, avec le paquet qui l'apporte. `None` : pas une vérification entière.
fn node_tool(args: &[&str]) -> Option<(&'static str, BTreeSet<String>)> {
    let (tool, rest) = args.split_first()?;
    match (*tool, rest) {
        // Sans `run`, vitest reste en attente de modifications.
        ("vitest", ["run"] | ["--run"]) => Some(("vitest", keys(&["vitest"]))),
        ("jest", [] | ["--ci"]) => Some(("jest", keys(&["jest"]))),
        ("knip", []) => Some(("knip", keys(&["knip"]))),
        ("eslint", _) if rest.iter().all(|a| [".", "src", "./src", "src/", "--max-warnings=0", "--max-warnings", "0"].contains(a)) => Some(("eslint", keys(&["eslint"]))),
        ("tsc", _) => {
            let (key, checks) = tsc(rest)?;
            checks.then(|| ("typescript", BTreeSet::from([key])))
        }
        _ => None,
    }
}

/// Clé d'un appel de `tsc`, et s'il ne fait que contrôler (`--noEmit`, `--build`).
fn tsc(args: &[&str]) -> Option<(String, bool)> {
    let (mut key, mut checks) = ("tsc".to_string(), false);
    let mut it = args.iter();
    while let Some(a) = it.next() {
        match *a {
            "--noEmit" | "-b" | "--build" => checks = true,
            "-p" | "--project" => match *it.next()? {
                "." | "tsconfig.json" | "./tsconfig.json" => {}
                p => key = format!("tsc -p {p}"),
            },
            "--skipLibCheck" => {}
            _ => return None,
        }
    }
    Some((key, checks))
}

fn cargo(args: &[&str]) -> Option<Cmd> {
    let mut args = args.to_vec();
    let mut dir = String::new();
    if let Some(i) = args.iter().position(|a| *a == "--manifest-path" || a.starts_with("--manifest-path=")) {
        let path = match args.remove(i).strip_prefix("--manifest-path=") {
            Some(p) => p,
            None if i < args.len() => args.remove(i),
            None => return None,
        };
        dir = path.strip_suffix("Cargo.toml")?.trim_end_matches('/').to_string();
    }
    let split = args.iter().position(|a| *a == "--").unwrap_or(args.len());
    let after = args.split_off(split);
    let (sub, flags) = match args.split_first()? {
        (&"nextest", rest) => (rest.first().filter(|r| **r == "run").map(|_| "nextest")?, &rest[1..]),
        (s, rest) => (*s, rest),
    };
    let known = ["--all", "--workspace", "--all-targets", "--all-features", "--no-default-features", "--release", "--locked", "--offline", "--tests", "--no-fail-fast"];
    let fmt_check = sub == "fmt" && (flags.contains(&"--check") || after == ["--", "--check"]);
    if !flags.iter().all(|f| known.contains(f) || (fmt_check && *f == "--check")) {
        return None;
    }
    let after_ok = match after.as_slice() {
        [] => true,
        [_, "-D", "warnings"] | [_, "-Dwarnings"] => sub == "clippy",
        [_, "--check"] => sub == "fmt",
        [_, a] => sub == "test" && a.starts_with("--test-threads="),
        _ => false,
    };
    let keys = match sub {
        "test" | "nextest" => keys(&["cargo check", "cargo test"]),
        "clippy" => keys(&["cargo check", "cargo clippy"]),
        "check" | "build" => keys(&["cargo check"]),
        "fmt" if fmt_check => keys(&["cargo fmt"]),
        _ => return None,
    };
    let command = std::iter::once("cargo").chain(args.iter().copied()).chain(after.iter().copied()).collect::<Vec<_>>().join(" ");
    after_ok.then_some(Cmd { command, kind: Kind::Cargo, dir, keys })
}

fn python(words: &[&str]) -> Option<Cmd> {
    let args = match words {
        ["uv", "run", "--no-sync", rest @ ..] | ["uv" | "poetry", "run", rest @ ..] => rest,
        _ => words,
    };
    let args = match args {
        ["python" | "python3" | "py", "-m", rest @ ..] => rest,
        _ => args,
    };
    let whole = |a: &[&str]| matches!(a, [] | ["." | "tests" | "tests/" | "test" | "test/"]);
    let key = match args {
        ["pytest", rest @ ..] if whole(rest) => "pytest",
        ["ruff", "check", rest @ ..] if whole(rest) => "ruff",
        ["mypy", "." | "src"] => "mypy",
        _ => return None,
    };
    cmd(words.join(" "), Kind::Python, keys(&[key]))
}

/// Commande de vérification du projet entier. `None` : autre chose, ou dans le doute.
pub fn recognize(words: &[String]) -> Option<Cmd> {
    // Ni variable, ni motif, ni caractère que `cmd` et `sh` liraient autrement.
    if !words.iter().all(|w| !w.is_empty() && w.chars().all(|c| c.is_ascii_alphanumeric() || "_-@./:=,+".contains(c))) {
        return None;
    }
    // Avant ou après `run`, `-s` rend npm silencieux.
    let words = strip_cosmetic(words);
    if let Some((pm, name, extra)) = script_ref(&words, is_check_name) {
        return if extra || !is_check_name(name) { None } else { cmd(script_command(pm, name), Kind::Script(name.into()), BTreeSet::new()) };
    }
    match words.as_slice() {
        ["pnpm" | "yarn", "exec", rest @ ..] | ["npx" | "bunx" | "yarn", rest @ ..] => {
            let (package, keys) = node_tool(rest)?;
            cmd(words.join(" "), Kind::Node(package), keys)
        }
        ["cargo", rest @ ..] => cargo(rest),
        ["go", sub @ ("test" | "vet" | "build"), rest @ ..] if rest.contains(&"./...") && rest.iter().all(|a| ["./...", "-race"].contains(a)) => {
            let keys = if *sub == "test" { keys(&["go build", "go test"]) } else { BTreeSet::from([format!("go {sub}")]) };
            cmd(words.join(" "), Kind::Go, keys)
        }
        ["make", target] if is_check_name(target) => cmd(words.join(" "), Kind::Make(target.to_string()), BTreeSet::new()),
        _ => python(&words),
    }
}

/// Clé d'une commande lue dans un script ou une recette, même si elle n'est pas proposable
/// seule (`tsc` qui écrit, `vite build`).
pub fn body_keys(words: &[String]) -> BTreeSet<String> {
    let bare = strip_cosmetic(words);
    let bare = match bare.as_slice() {
        ["npx" | "bunx", rest @ ..] | ["pnpm" | "yarn", "exec", rest @ ..] => rest,
        all => all,
    };
    if let Some((_, k)) = node_tool(bare) {
        return k;
    }
    match bare {
        ["tsc", rest @ ..] => tsc(rest).map(|(k, _)| BTreeSet::from([k])),
        // Lancé sans terminal, vitest ne tourne qu'une fois.
        ["vitest"] => Some(keys(&["vitest"])),
        ["vitest" | "jest", "run" | "--coverage" | "--ci", rest @ ..] if rest.iter().all(|a| a.starts_with('-')) => Some(keys(&[bare[0]])),
        _ => recognize(words).map(|c| c.keys).filter(|k| !k.is_empty()),
    }
    .unwrap_or_else(|| BTreeSet::from([words.join(" ")]))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(text: &str) -> Vec<(String, String)> {
        lines(text, "C:/p", false).iter().filter_map(|l| recognize(&l.words).map(|c| (c.command, join(&l.dir, if c.dir.is_empty() { "." } else { &c.dir }).unwrap()))).collect()
    }

    fn one(text: &str) -> Option<String> {
        let mut f = found(text);
        assert!(f.len() <= 1, "{f:?}");
        f.pop().map(|(c, _)| c)
    }

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
    }

    #[test]
    fn strips_cd_redirections_and_pipes() {
        assert_eq!(found("cd src-tauri && cargo test 2>&1 | tail -20"), pairs(&[("cargo test", "C:/p/src-tauri")]));
        assert_eq!(found("cd /c/p/app; npm test > out.txt 2>/dev/null; echo $?"), pairs(&[("npm test", "C:/p/app")]));
        assert_eq!(found("npm run build &> log.txt && npx vitest run --reporter=dot"), pairs(&[("npm run build", "C:/p"), ("npx vitest run", "C:/p")]));
        assert_eq!(
            found("npx tsc --noEmit 2>&1 | tail -20 && npm run -s i18n:check 2>&1 | tail -5 && (cd src-tauri && timeout 170 cargo test 2>&1 | grep -E \"^(a|b)\") ; npm test"),
            pairs(&[("npx tsc --noEmit", "C:/p"), ("npm run i18n:check", "C:/p"), ("cargo test", "C:/p/src-tauri"), ("npm test", "C:/p")])
        );
        assert_eq!(found("cargo test --manifest-path src-tauri/Cargo.toml -q"), pairs(&[("cargo test", "C:/p/src-tauri")]));
        assert_eq!(found("cd sub && cd .. && cargo clippy --all-targets -- -D warnings"), pairs(&[("cargo clippy --all-targets -- -D warnings", "C:/p")]));
        // Dossier inconnu : rien.
        assert!(found("cd $DIR && npm test").is_empty() && found("cd ~/x && npm test").is_empty() && found("popd; npm test").is_empty());
    }

    #[test]
    fn powershell() {
        let f = |t: &str| lines(t, r"C:\p", true).iter().filter_map(|l| recognize(&l.words).map(|c| (c.command, l.dir.clone()))).collect::<Vec<_>>();
        assert_eq!(f("Set-Location C:\\p\\src-tauri; cargo test 2>&1 | Select-Object -Last 20"), pairs(&[("cargo test", "C:/p/src-tauri")]));
        assert_eq!(f("Set-Location -LiteralPath \"C:\\p\\a b\"; npm test *> $null"), pairs(&[("npm test", "C:/p/a b")]));
    }

    #[test]
    fn heredocs_quotes_and_comments_are_not_commands() {
        assert_eq!(found("cat > x.sh <<'EOF'\nnpm run build\ncargo test\nEOF\nnpm test"), pairs(&[("npm test", "C:/p")]));
        assert!(found("cat <<EOF\nnpm test\nEOF").is_empty());
        assert!(found("git commit -m \"x\nnpm test\n\"").is_empty());
        assert!(found("# npm test\necho 'a && npm test'").is_empty());
        assert!(found("echo 'jamais fermé && npm test").is_empty());
        assert!(found("echo $(npm test) `npm test`").is_empty());
    }

    #[test]
    fn never_proposed() {
        for t in [
            "npm run dev", "npm start", "npx vitest", "npx vitest --watch", "npm run test:watch", "npm run test:ui", "npm run lint:fix", "npm test -- --watch",
            "npm publish", "npm run release:check", "npm install", "npm ci", "npm version patch", "npm run deploy", "npm run prod",
            "cargo run", "cargo publish", "cargo install x", "cargo clean", "cargo fmt", "cargo clippy --fix", "git push", "make", "make deploy", "rm -rf dist",
            // Dans le doute.
            "FOO=1 npm test", "npm test $X", "npx --yes vitest run", "npx cowsay", "npx tsc", "cargo +nightly test", "npm --prefix app test", "uv sync",
        ] {
            assert_eq!(one(t), None, "{t}");
        }
    }

    #[test]
    fn a_filtered_test_is_not_a_project_check() {
        for t in [
            "npx vitest run src/a.test.ts", "npx vitest run -t nom", "npm test -- checks", "npm test src/a.test.ts", "cargo test suggestions::", "cargo test -- --ignored",
            "cargo test -p x", "cargo test --lib", "cargo test --test it", "go test ./pkg", "pytest tests/test_a.py", "pytest -k nom", "npx eslint src/a.ts",
        ] {
            assert_eq!(one(t), None, "{t}");
        }
    }

    #[test]
    fn keeps_meaningful_options_and_groups_the_rest() {
        assert_eq!(one("cargo test --workspace --quiet").as_deref(), Some("cargo test --workspace"));
        assert_eq!(one("cargo test -- --nocapture").as_deref(), Some("cargo test"));
        assert_eq!(one("npm run test").as_deref(), Some("npm test"));
        assert_eq!(one("yarn exec vitest run").as_deref(), Some("yarn exec vitest run"));
        assert_eq!(one("yarn build").as_deref(), Some("yarn run build"));
        assert_eq!(one("pnpm run typecheck --silent").as_deref(), Some("pnpm run typecheck"));
        assert_eq!(one("go test -race ./...").as_deref(), Some("go test -race ./..."));
        assert_eq!(one("poetry run pytest -q").as_deref(), Some("poetry run pytest"));
        assert_eq!(one("python -m pytest tests/").as_deref(), Some("python -m pytest tests/"));
        assert_eq!(one("cargo fmt --all -- --check").as_deref(), Some("cargo fmt --all -- --check"));
    }
}
