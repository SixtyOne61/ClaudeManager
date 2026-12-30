//! Perforce : la changelist cible est une changelist en attente du workspace. Toutes les
//! commandes tournent dans le dossier du projet, pour que `P4CONFIG` y soit pris en compte, et
//! en sortie JSON (`-Mj -ztag`) : un objet par ligne, les erreurs ayant un champ `severity`.

use super::{base_name, diff, failed, relative, Changelist, FileDiff, Kind, LooseFile, Output, Repo, Status};
use crate::ui_error::ui_err;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

type Record = Map<String, Value>;

/// Gravité p4 à partir de laquelle un enregistrement est une erreur (`E_FAILED`).
const SEVERITY_ERROR: u64 = 3;

fn run(program: &str, args: &[&str], dir: &Path, stdin: Option<&str>) -> Result<Output, String> {
    #[cfg(test)]
    if let Some(out) = fake::answer(args, stdin) {
        return if out.stdout == fake::TIMEOUT { Err(super::timed_out(program, args, super::QUICK)) } else { Ok(out) };
    }
    super::run(program, args, dir, stdin)
}

/// Faux serveur des tests : une fonction répond à la place de `p4`, dans le fil du test.
#[cfg(test)]
pub(crate) mod fake {
    use super::Output;
    use std::cell::RefCell;

    /// Réponse d'un serveur bloqué : la commande dépasse son délai.
    pub const TIMEOUT: &str = "<délai dépassé>";

    /// Arguments sans `-Mj -ztag`, joints par des espaces, et stdin → sortie standard.
    type Server = Box<dyn Fn(&str, &str) -> String>;
    thread_local!(static SERVER: RefCell<Option<Server>> = const { RefCell::new(None) });

    pub fn serve(f: impl Fn(&str, &str) -> String + 'static) {
        SERVER.with(|s| *s.borrow_mut() = Some(Box::new(f)));
    }

    pub(super) fn answer(args: &[&str], stdin: Option<&str>) -> Option<Output> {
        let args: Vec<&str> = args.iter().copied().filter(|a| !matches!(*a, "-Mj" | "-ztag")).collect();
        SERVER.with(|s| s.borrow().as_ref().map(|f| f(&args.join(" "), stdin.unwrap_or("")))).map(|stdout| Output {
            // Comme p4 : une erreur, même parmi d'autres enregistrements, donne un code non nul.
            ok: !stdout.contains("\"severity\":3"),
            stdout,
            stderr: String::new(),
        })
    }
}

/// Lance `p4 -Mj -ztag <args>` et lit les enregistrements. Une erreur p4 devient une erreur
/// avec son texte brut ; les avertissements (« fichier non ouvert »…) sont ignorés.
fn p4(dir: &Path, args: &[&str], stdin: Option<&str>) -> Result<Vec<Record>, String> {
    let mut all = vec!["-Mj", "-ztag"];
    all.extend_from_slice(args);
    let out = run("p4", &all, dir, stdin)?;
    let recs = parse_records(&out.stdout)?;
    if !out.ok && recs.is_empty() {
        return Err(failed(&out));
    }
    Ok(recs)
}

/// Lance `p4 <args>` en sortie texte (diff, print).
fn p4_text(dir: &Path, args: &[&str], stdin: Option<&str>) -> Result<String, String> {
    let out = run("p4", args, dir, stdin)?;
    if !out.ok {
        return Err(failed(&out));
    }
    Ok(out.stdout)
}

/// Sortie `-Mj` lue en une passe : enregistrements de données, et messages `(sévérité, texte)`.
fn split_records(stdout: &str) -> (Vec<Record>, Vec<(u64, String)>) {
    let mut recs = Vec::new();
    let mut messages = Vec::new();
    for line in stdout.lines().filter(|l| l.trim_start().starts_with('{')) {
        let Ok(Value::Object(rec)) = serde_json::from_str::<Value>(line) else { continue };
        match rec.get("severity") {
            Some(sev) => messages.push((sev.as_u64().unwrap_or(0), field(&rec, "data").trim().to_string())),
            None => recs.push(rec),
        }
    }
    (recs, messages)
}

fn parse_records(stdout: &str) -> Result<Vec<Record>, String> {
    let (recs, messages) = split_records(stdout);
    match messages.into_iter().find(|(sev, _)| *sev >= SEVERITY_ERROR) {
        Some((_, data)) => Err(ui_err("vcs.commandFailed", json!({ "detail": data }))),
        None => Ok(recs),
    }
}

/// Tout le dossier `dir`, en spécification de fichiers p4 (`<dossier>/...`).
fn tree_spec(dir: &Path) -> String {
    format!("{}{}...", dir.to_string_lossy().trim_end_matches(['\\', '/']), std::path::MAIN_SEPARATOR)
}

fn field<'a>(rec: &'a Record, name: &str) -> &'a str {
    rec.get(name).and_then(Value::as_str).unwrap_or("")
}

/// Le dossier est-il couvert par un workspace p4 ? Lit le workspace et l'utilisateur
/// (`p4 info`), puis vérifie que le dossier est dans la vue du workspace (`p4 where`).
/// Erreur : p4 n'a pas répondu à temps, on ne sait pas.
pub fn detect(dir: &Path) -> Result<Option<Repo>, String> {
    let info = super::answered(p4(dir, &["info"], None))?.unwrap_or_default();
    let Some(info) = info.first() else { return Ok(None) };
    let client = field(info, "clientName");
    if client.is_empty() || client == "*unknown*" {
        return Ok(None);
    }
    let mapped = super::answered(p4(dir, &["where", &tree_spec(dir)], None))?.unwrap_or_default();
    Ok(mapped.iter().any(|r| !field(r, "depotFile").is_empty()).then(|| Repo {
        kind: Kind::P4,
        root: dir.to_path_buf(),
        client: Some(client.to_string()),
        user: Some(field(info, "userName").to_string()).filter(|u| !u.is_empty()),
    }))
}

/// Changelists en attente du workspace : `default` d'abord, puis les numérotées.
pub fn pending(repo: &Repo) -> Result<Vec<Changelist>, String> {
    let mut args = vec!["changes", "-s", "pending", "-l"];
    if let Some(c) = &repo.client {
        args.extend_from_slice(&["-c", c]);
    }
    if let Some(u) = &repo.user {
        args.extend_from_slice(&["-u", u]);
    }
    let recs = p4(&repo.root, &args, None)?;
    let mut out = vec![Changelist { change: "default".into(), description: String::new() }];
    out.extend(recs.iter().map(|r| Changelist { change: field(r, "change").to_string(), description: field(r, "desc").trim().to_string() }));
    Ok(out)
}

/// Action p4 → état du fichier.
fn status_of(action: &str) -> Status {
    match action {
        "add" | "move/add" | "branch" | "import" => Status::Added,
        "delete" | "move/delete" | "purge" | "archive" => Status::Deleted,
        _ => Status::Modified,
    }
}

/// Type de fichier p4 binaire ? (`binary`, `ubinary`, `binary+l`, `apple`, `resource`…)
fn is_binary_type(t: &str) -> bool {
    let base = t.split('+').next().unwrap_or("");
    base.contains("binary") || base == "apple" || base == "resource"
}

/// Chemins locaux de fichiers du dépôt (`p4 where`), par chemin dépôt.
fn local_paths(repo: &Repo, depot: &[String]) -> Result<HashMap<String, String>, String> {
    if depot.is_empty() {
        return Ok(HashMap::new());
    }
    let input = depot.join("\n");
    let recs = p4(&repo.root, &["-x", "-", "where"], Some(&input))?;
    Ok(recs
        .iter()
        .filter(|r| !r.contains_key("unmap"))
        .map(|r| (field(r, "depotFile").to_string(), field(r, "path").to_string()))
        .collect())
}

/// Fichiers ouverts dans `change`, avec leur diff.
/// `ignore_ws` : `p4 diff -duwl` (espaces, tabs et fins de ligne ignorés ; p4 ne sait pas ignorer
/// les lignes vides).
pub fn files(repo: &Repo, change: &str, ignore_ws: bool) -> Result<Vec<FileDiff>, String> {
    let opened = p4(&repo.root, &["opened", "-c", change], None)?;
    Ok(diff_opened(repo, &opened, true, ignore_ws)?.into_iter().map(|(_, f)| f).collect())
}

/// Travail d'un seul ticket du Chantier : fichiers de `change`, et fichiers que sa conversation a
/// modifiés (`edited`) restés ouverts dans une autre changelist ; seulement ce qui a changé
/// depuis la photo de départ `base`.
pub fn ticket_files(repo: &Repo, change: &str, base: &super::ticket::Base, edited: &[String], ignore_ws: bool) -> Result<Vec<FileDiff>, String> {
    let mut opened = p4(&repo.root, &["opened", "-c", change], None)?;
    add_missing(&mut opened, opened_among(repo, edited).unwrap_or_default());
    Ok(diff_opened(repo, &opened, true, ignore_ws)?.into_iter().filter_map(|(local, f)| base.narrow(&local, f, ignore_ws)).collect())
}

/// Ajoute à `opened` les enregistrements de `more` qui n'y sont pas.
fn add_missing(opened: &mut Vec<Record>, more: Vec<Record>) {
    for r in more {
        if !opened.iter().any(|o| field(o, "depotFile") == field(&r, "depotFile")) {
            opened.push(r);
        }
    }
}

/// Changements d'une conversation : fichiers de sa changelist `change`, et fichiers que ses outils
/// ont modifiés (`edited`), où qu'ils soient ouverts dans le workspace, ou pas ouverts du tout.
/// `base` : ticket du Chantier, réduit à son travail comme [`ticket_files`]. Un fichier ouvert mais
/// identique au dépôt n'est pas listé.
pub fn conversation_files(repo: &Repo, change: Option<&str>, base: Option<&super::ticket::Base>, edited: &[String], ignore_ws: bool) -> Result<Vec<FileDiff>, String> {
    let mut opened = match change {
        None => Vec::new(),
        Some(c) => match p4(&repo.root, &["opened", "-c", c], None) {
            // Supprimée hors de l'app : il reste les fichiers modifiés par les outils.
            Err(e) if super::changelist::change_gone(&raw_error(&e)) => Vec::new(),
            r => r?,
        },
    };
    let all: Vec<&str> = edited.iter().map(String::as_str).collect();
    add_missing(&mut opened, among(repo, &["opened"], &all)?);
    let same = identical(repo, &opened);
    let (same, opened): (Vec<Record>, Vec<Record>) = opened.into_iter().partition(|r| same.contains(field(r, "depotFile")));
    // Revenu à la version du dépôt : un changement seulement si le ticket est parti d'autre chose.
    let mut found = diff_opened(repo, &opened, true, ignore_ws)?;
    let reverted = if base.is_some() { diff_opened(repo, &same, true, ignore_ws)? } else { Vec::new() };
    found.extend(reverted.into_iter().filter(|(local, _)| base.is_some_and(|b| b.knows(local))));

    // Modifiés sans avoir été ouverts (serveur injoignable à ce moment-là, par exemple).
    let known: HashSet<String> = opened_keys(repo, opened.iter().chain(&same))?;
    let rest: Vec<&str> = all.into_iter().filter(|f| !known.contains(&crate::fsutil::path_key(f))).collect();
    let loose = among(repo, &["reconcile", "-n"], &rest)?;
    found.extend(diff_opened(repo, &loose, false, ignore_ws)?);

    let mut out: Vec<FileDiff> = match base {
        Some(b) => found.into_iter().filter_map(|(local, f)| b.narrow(&local, f, ignore_ws)).collect(),
        None => found.into_iter().map(|(_, f)| f).collect(),
    };
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// Chemins locaux comparables de fichiers ouverts.
fn opened_keys<'a>(repo: &Repo, opened: impl Iterator<Item = &'a Record>) -> Result<HashSet<String>, String> {
    let depot: Vec<String> = opened.map(|r| field(r, "depotFile").to_string()).collect();
    Ok(local_paths(repo, &depot)?.values().map(|l| crate::fsutil::path_key(l)).collect())
}

/// Fichiers ouverts en modification mais identiques à la version du dépôt (chemins dépôt). p4 ne
/// répond pas : aucun, ils restent listés.
fn identical(repo: &Repo, opened: &[Record]) -> HashSet<String> {
    let edited: Vec<&str> = opened.iter().filter(|r| status_of(field(r, "action")) == Status::Modified).map(|r| field(r, "depotFile")).collect();
    let recs = among(repo, &["diff", "-sr"], &edited).unwrap_or_default();
    recs.iter().map(|r| field(r, "depotFile").to_string()).collect()
}

/// Fichiers ouverts du workspace : `(chemin local, changelist)`. Erreur : texte brut du serveur.
pub fn opened_locals(repo: &Repo) -> Result<Vec<(String, String)>, String> {
    let opened = p4(&repo.root, &["opened"], None).map_err(|e| raw_error(&e))?;
    let depot: Vec<String> = opened.iter().map(|r| field(r, "depotFile").to_string()).collect();
    let mut locals = local_paths(repo, &depot).map_err(|e| raw_error(&e))?;
    Ok(opened.iter().filter_map(|r| Some((locals.remove(field(r, "depotFile"))?, field(r, "change").to_string()))).collect())
}

/// Diff des fichiers `opened` (enregistrements de `p4 opened`), avec leur chemin local. `is_open`
/// faux : enregistrements de `p4 reconcile -n`, que `p4 diff` ne compare qu'avec `-f`.
fn diff_opened(repo: &Repo, opened: &[Record], is_open: bool, ignore_ws: bool) -> Result<Vec<(String, FileDiff)>, String> {
    let depot: Vec<String> = opened.iter().map(|r| field(r, "depotFile").to_string()).collect();
    let locals = local_paths(repo, &depot)?;

    struct Item {
        depot: String,
        local: String,
        status: Status,
        binary: bool,
    }
    let items: Vec<Item> = opened
        .iter()
        .map(|r| {
            let depot = field(r, "depotFile").to_string();
            Item {
                local: locals.get(&depot).cloned().unwrap_or_default(),
                status: status_of(field(r, "action")),
                binary: is_binary_type(field(r, "type")),
                depot,
            }
        })
        .collect();

    // Diffs des fichiers modifiés, en une seule commande ; la liste passe par stdin (`-x -`)
    // pour ne pas dépasser la longueur maximale d'une ligne de commande Windows.
    let edited: Vec<&str> = items.iter().filter(|i| i.status == Status::Modified && !i.binary && !i.local.is_empty()).map(|i| i.local.as_str()).collect();
    let mut chunks = HashMap::new();
    if !edited.is_empty() {
        let mut args = vec!["-x", "-", "diff"];
        if !is_open {
            args.push("-f");
        }
        args.push(if ignore_ws { "-duwl" } else { "-du" });
        chunks = split_diff(&p4_text(&repo.root, &args, Some(&edited.join("\n")))?);
    }

    let mut out: Vec<(String, FileDiff)> = items
        .iter()
        .map(|i| {
            let path = if i.local.is_empty() { i.depot.clone() } else { relative(&repo.root, Path::new(&i.local)) };
            let mut binary = i.binary;
            let diff = if binary {
                None
            } else {
                match i.status {
                    Status::Modified => Some(diff::with_header(&path, chunks.get(&normalize(&i.local)).map(String::as_str).unwrap_or(""))),
                    Status::Added => {
                        let bytes = std::fs::read(&i.local).unwrap_or_default();
                        binary = diff::is_binary(&bytes);
                        (!binary).then(|| diff::added(&path, &String::from_utf8_lossy(&bytes)))
                    }
                    Status::Deleted => {
                        let old = p4_text(&repo.root, &["print", "-q", &format!("{}#have", i.depot)], None).unwrap_or_default();
                        Some(diff::deleted(&path, &old))
                    }
                }
            };
            (i.local.clone(), FileDiff { path, status: i.status, binary, diff, view: None, ws_only: false, external_diff: false })
        })
        .collect();
    out.sort_by(|a, b| a.1.path.cmp(&b.1.path));
    Ok(out)
}

fn normalize(p: &str) -> String {
    p.replace('/', "\\").to_lowercase()
}

/// Découpe la sortie de `p4 diff -du` par fichier. Clé : chemin local normalisé. Deux formes
/// d'en-tête selon les versions :
/// - `--- //depot/x<TAB>date` puis `+++ C:\chemin\x`, puis les blocs `@@` ;
/// - `==== //depot/x#3 - C:\chemin\x ====` puis les blocs `@@`.
fn split_diff(text: &str) -> HashMap<String, String> {
    let mut out: HashMap<String, String> = HashMap::new();
    let mut current: Option<String> = None;
    // Ligne `--- //…` en attente : en-tête si la suivante est `+++ `, sinon ligne supprimée.
    let mut pending: Option<&str> = None;
    for line in text.split_inclusive('\n') {
        let t = line.trim_end_matches(['\r', '\n']);
        let header = if t.starts_with("==== ") && t.ends_with(" ====") {
            let inner = &t[5..t.len() - 5];
            Some(inner.split_once(" - ").map(|(_, l)| l).unwrap_or(inner))
        } else if pending.is_some() && t.starts_with("+++ ") {
            Some(t[4..].split('\t').next().unwrap_or(""))
        } else {
            None
        };
        if let Some(p) = pending.take().filter(|_| header.is_none()) {
            if let Some(c) = &current {
                out.get_mut(c).unwrap().push_str(p);
            }
        }
        if header.is_none() && t.starts_with("--- //") {
            pending = Some(line);
            continue;
        }
        if let Some(local) = header {
            let key = normalize(local);
            out.insert(key.clone(), String::new());
            current = Some(key);
        } else if let Some(c) = &current {
            out.get_mut(c).unwrap().push_str(line);
        }
    }
    if let (Some(p), Some(c)) = (pending, &current) {
        out.get_mut(c).unwrap().push_str(p);
    }
    out
}

/// Fichiers modifiés sur le disque dans le dossier du projet mais ouverts nulle part
/// (`p4 reconcile -n`). Rien n'est ouvert.
pub fn loose_files(repo: &Repo) -> Result<Vec<LooseFile>, String> {
    let recs = p4(&repo.root, &["reconcile", "-n", &tree_spec(&repo.root)], None)?;
    let depot: Vec<String> = recs.iter().map(|r| field(r, "depotFile").to_string()).collect();
    let locals = local_paths(repo, &depot)?;
    let mut out: Vec<LooseFile> = recs
        .iter()
        .map(|r| {
            let d = field(r, "depotFile");
            let local = locals.get(d).cloned().unwrap_or_else(|| field(r, "clientFile").to_string());
            LooseFile { path: relative(&repo.root, Path::new(&local)), local_path: local, status: status_of(field(r, "action")) }
        })
        .collect();
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// Ouvre des fichiers (chemins locaux) dans `change`, avec l'action qui convient (ajout,
/// modification ou suppression).
pub fn add_to_changelist(repo: &Repo, change: &str, files: &[String]) -> Result<(), String> {
    if files.is_empty() {
        return Ok(());
    }
    // Liste sur stdin (`-x -`) : longueur de ligne de commande limitée sous Windows.
    p4(&repo.root, &["-x", "-", "reconcile", "-c", change], Some(&files.join("\n"))).map(|_| ())
}

/// Remplace la description d'un formulaire de changelist (`p4 change -o`).
fn set_description(form: &str, message: &str) -> String {
    let mut out = String::new();
    let mut skipping = false;
    for line in form.split_inclusive('\n') {
        if line.starts_with("Description:") {
            out.push_str("Description:\n");
            for l in message.trim().lines() {
                out.push('\t');
                out.push_str(l);
                out.push('\n');
            }
            out.push('\n');
            skipping = true;
            continue;
        }
        if skipping {
            if line.starts_with('\t') || line.trim().is_empty() {
                continue;
            }
            skipping = false;
        }
        out.push_str(line);
    }
    out
}

/// `change` est-elle encore une changelist en attente ? `Some(false)` : supprimée ou soumise
/// (p4 renumérote à la soumission) ; `None` : p4 n'a pas répondu (réseau, login…).
pub fn is_pending(repo: &Repo, change: &str) -> Option<bool> {
    let recs = p4(&repo.root, &["describe", "-s", change], None).ok()?;
    Some(recs.first().is_some_and(|r| field(r, "status") == "pending"))
}

/// `change` a-t-elle au moins un fichier ouvert ? `None` : p4 n'a pas répondu.
pub fn has_opened(repo: &Repo, change: &str) -> Option<bool> {
    let recs = p4(&repo.root, &["opened", "-m", "1", "-c", change], None).ok()?;
    Some(!recs.is_empty())
}

/// Changelist où sont ouverts la plupart de ces fichiers (chemins locaux ou dépôt) : `default` si aucun
/// n'est dans une changelist numérotée, `None` si aucun n'est ouvert.
pub fn changelist_of_files(repo: &Repo, files: &[String]) -> Option<String> {
    most_common_change(opened_among(repo, files)?.iter().map(|r| field(r, "change")))
}

/// Enregistrements `p4 opened` de ceux de ces fichiers (chemins locaux ou dépôt) qui sont ouverts.
fn opened_among(repo: &Repo, files: &[String]) -> Option<Vec<Record>> {
    // Seulement les fichiers du projet (pas les fichiers temporaires de l'agent) ; une erreur
    // sur un fichier n'empêche pas de lire les autres.
    let root = repo.root.to_string_lossy().replace('/', "\\").to_lowercase();
    let inside: Vec<&str> = files.iter().map(String::as_str).filter(|f| f.starts_with("//") || f.replace('/', "\\").to_lowercase().starts_with(&root)).collect();
    if inside.is_empty() {
        return None;
    }
    among(repo, &["opened"], &inside).ok()
}

/// `p4 <args>` sur ces fichiers, donnés par stdin. Une erreur sur un fichier (hors du workspace…)
/// n'empêche pas de lire les autres ; une erreur générale (session expirée…) est renvoyée.
fn among(repo: &Repo, args: &[&str], files: &[&str]) -> Result<Vec<Record>, String> {
    if files.is_empty() {
        return Ok(Vec::new());
    }
    let mut all = vec!["-Mj", "-ztag", "-x", "-"];
    all.extend_from_slice(args);
    let out = run("p4", &all, &repo.root, Some(&files.join("\n")))?;
    let (recs, messages) = split_records(&out.stdout);
    if recs.is_empty() {
        if let Some((_, data)) = messages.iter().find(|(sev, data)| *sev >= SEVERITY_ERROR && !super::changelist::ignorable(data)) {
            return Err(ui_err("vcs.commandFailed", json!({ "detail": data })));
        }
        if !out.ok && messages.is_empty() {
            return Err(failed(&out));
        }
    }
    Ok(recs)
}

/// Changelist numérotée la plus fréquente, sinon `default` s'il y en a.
fn most_common_change<'a>(changes: impl Iterator<Item = &'a str>) -> Option<String> {
    let mut counts: HashMap<&str, usize> = HashMap::new();
    let mut any_default = false;
    for c in changes {
        if c == "default" {
            any_default = true;
        } else if !c.is_empty() {
            *counts.entry(c).or_default() += 1;
        }
    }
    counts
        .into_iter()
        .max_by(|a, b| a.1.cmp(&b.1).then(b.0.cmp(a.0)))
        .map(|(c, _)| c.to_string())
        .or_else(|| any_default.then(|| "default".to_string()))
}

/// Texte brut d'une erreur p4 (message du serveur), pour la changelist de conversation.
pub(super) fn raw_error(e: &str) -> String {
    serde_json::from_str::<Value>(e)
        .ok()
        .and_then(|v| v["params"]["detail"].as_str().map(str::to_string))
        .unwrap_or_else(|| e.to_string())
}

/// Crée une changelist en attente avec `description`, sans y déplacer les fichiers de la
/// changelist par défaut. Renvoie son numéro ; erreur : texte brut.
pub fn create_changelist(repo: &Repo, description: &str) -> Result<String, String> {
    let form = p4_text(&repo.root, &["change", "-o"], None).map_err(|e| raw_error(&e))?;
    // Le formulaire d'une nouvelle changelist liste les fichiers de la changelist par défaut :
    // on les retire pour ne pas les y déplacer.
    let form = match form.find("\nFiles:") {
        Some(i) => form[..i + 1].to_string(),
        None => form,
    };
    let out = run("p4", &["change", "-i"], &repo.root, Some(&set_description(&form, description))).map_err(|e| raw_error(&e))?;
    if !out.ok {
        return Err(out.raw());
    }
    // « Change 12345 created. »
    out.stdout
        .split_whitespace()
        .skip_while(|w| *w != "Change")
        .nth(1)
        .filter(|n| n.chars().all(|c| c.is_ascii_digit()))
        .map(str::to_string)
        .ok_or_else(|| out.raw())
}

/// `p4 <verb> -n` (simulation) : le fichier serait-il ouvert ? Non s'il est déjà ouvert, déjà
/// suivi (`add`) ou inconnu du serveur (`edit`). Erreur : texte brut du serveur.
pub fn would_open(repo: &Repo, verb: &str, path: &str) -> Result<bool, String> {
    let out = run("p4", &["-Mj", "-ztag", verb, "-n", path], &repo.root, None).map_err(|e| raw_error(&e))?;
    preview_opens(&out.stdout).unwrap_or_else(|| if out.ok { Ok(false) } else { Err(out.raw()) })
}

/// Lit la sortie d'une simulation : seul un fichier qui serait ouvert a un `depotFile`. `None` :
/// ni fichier ni erreur.
fn preview_opens(stdout: &str) -> Option<Result<bool, String>> {
    let (recs, messages) = split_records(stdout);
    if let Some((_, data)) = messages.into_iter().find(|(sev, _)| *sev >= SEVERITY_ERROR) {
        return Some(Err(data));
    }
    recs.iter().any(|r| r.contains_key("depotFile")).then_some(Ok(true))
}

/// Supprime une changelist en attente ; p4 refuse si elle contient des fichiers.
pub fn delete_changelist(repo: &Repo, change: &str) -> Result<(), String> {
    p4(&repo.root, &["change", "-d", change], None).map(|_| ()).map_err(|e| raw_error(&e))
}

/// `p4 <verb> -c <change> <fichier>` (`edit` ou `add`). Erreur : texte brut du serveur.
pub fn open_file(repo: &Repo, verb: &str, change: &str, path: &str) -> Result<(), String> {
    let out = run("p4", &["-Mj", "-ztag", verb, "-c", change, path], &repo.root, None).map_err(|e| raw_error(&e))?;
    let (recs, messages) = split_records(&out.stdout);
    if let Some((_, data)) = messages.iter().find(|(sev, _)| *sev >= SEVERITY_ERROR) {
        return Err(data.clone());
    }
    // Avertissements : sans enregistrement de fichier ouvert, on renvoie leur texte pour que
    // l'appelant décide.
    let warnings: Vec<String> = messages.into_iter().map(|(_, data)| data).collect();
    if !out.ok {
        return Err(if warnings.is_empty() { out.raw() } else { warnings.join("\n") });
    }
    let opened = recs.iter().any(|r| r.contains_key("depotFile"));
    if !opened && !warnings.is_empty() {
        return Err(warnings.join("\n"));
    }
    Ok(())
}

/// Un fichier local vu du serveur.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FileState {
    /// Le fichier a une révision au dépôt, non supprimée à la tête.
    pub tracked: bool,
    /// Action si le fichier est ouvert (`edit`, `add`, `move/add`…), dans une changelist ou une autre.
    pub opened: Option<String>,
}

/// État de `path` (chemin local). Fichier inconnu du serveur : ni suivi ni ouvert.
pub fn file_state(repo: &Repo, path: &str) -> Result<FileState, String> {
    let recs = p4(&repo.root, &["fstat", "-T", "headRev,headAction,action", path], None).map_err(|e| raw_error(&e))?;
    let Some(rec) = recs.first() else { return Ok(FileState::default()) };
    let head_action = field(rec, "headAction");
    Ok(FileState {
        tracked: !field(rec, "headRev").is_empty() && !head_action.contains("delete"),
        opened: Some(field(rec, "action").to_string()).filter(|a| !a.is_empty()),
    })
}

/// `p4 move -c <change> <from> <to>` (fichier déjà ouvert). Erreur : texte brut du serveur.
pub fn move_file(repo: &Repo, change: &str, from: &str, to: &str) -> Result<(), String> {
    p4(&repo.root, &["move", "-c", change, from, to], None).map(|_| ()).map_err(|e| raw_error(&e))
}

/// `p4 revert <fichier>` : annule l'ouverture (un fichier ouvert en ajout reste sur le disque).
pub fn revert_file(repo: &Repo, path: &str) -> Result<(), String> {
    p4(&repo.root, &["revert", path], None).map(|_| ()).map_err(|e| raw_error(&e))
}

/// Version de base (`#have`, la révision dont le workspace est parti) d'un fichier **modifié**
/// (`rel_path` : relatif au dossier du projet), écrite dans `dest_dir` sous `<nom>#<have>.<ext>`.
/// Fichier ajouté, supprimé ou absent du dépôt : erreur.
pub fn base_file(repo: &Repo, rel_path: &str, dest_dir: &Path) -> Result<PathBuf, String> {
    let local = repo.root.join(rel_path.replace('/', std::path::MAIN_SEPARATOR_STR));
    let local = local.to_string_lossy();
    let recs = p4(&repo.root, &["fstat", "-T", "haveRev,action", &local], None)?;
    let rec = recs.first();
    let have = rec.map(|r| field(r, "haveRev")).unwrap_or("");
    let action = rec.map(|r| field(r, "action")).unwrap_or("");
    if have.is_empty() || have == "none" || (!action.is_empty() && status_of(action) != Status::Modified) {
        return Err(ui_err("vcs.noBaseFile", json!({ "path": rel_path })));
    }
    let dest = dest_dir.join(base_name(rel_path, have));
    // p4 écrit le fichier en lecture seule : on le rend modifiable pour le réécrire ou le
    // supprimer ensuite.
    super::prepare_base(&dest)?;
    // `-o` accepte un `#` dans le chemin de sortie (vérifié sur un serveur 2024.2).
    let out = run("p4", &["print", "-q", "-o", &dest.to_string_lossy(), &format!("{local}#have")], &repo.root, None)?;
    if !out.ok || !dest.is_file() {
        return Err(failed(&out));
    }
    super::make_writable(&dest);
    Ok(dest)
}

/// « Approuver » : soumet `change` avec `message` comme description.
pub fn submit(repo: &Repo, change: &str, message: &str) -> Result<String, String> {
    if message.trim().is_empty() {
        return Err(ui_err("vcs.emptyMessage", json!({})));
    }
    let out = if change == "default" {
        run("p4", &["submit", "-d", message.trim()], &repo.root, None)?
    } else {
        let form = p4_text(&repo.root, &["change", "-o", change], None)?;
        let updated = run("p4", &["change", "-i"], &repo.root, Some(&set_description(&form, message)))?;
        if !updated.ok {
            return Err(failed(&updated));
        }
        run("p4", &["submit", "-c", change], &repo.root, None)?
    };
    if !out.ok {
        return Err(failed(&out));
    }
    Ok(out.raw())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_and_errors() {
        let ok = "{\"change\":\"12\",\"desc\":\"x\"}\n{\"data\":\"warn\",\"generic\":17,\"severity\":2}\n";
        assert_eq!(parse_records(ok).unwrap().len(), 1);
        let err = "{\"data\":\"Client 'X' unknown\\n\",\"generic\":2,\"severity\":3}\n";
        let e = parse_records(err).unwrap_err();
        assert!(e.contains("vcs.commandFailed") && e.contains("Client 'X' unknown"));
    }

    /// Sorties relevées sur un serveur 2024.2.
    #[test]
    fn preview_tells_if_file_would_open() {
        let edit = r#"{"action":"edit","clientFile":"C:\\w\\a","depotFile":"//depot/a","type":"utf8","workRev":"8"}"#;
        assert_eq!(preview_opens(edit), Some(Ok(true)));
        let add = "{\"data\":\"C:\\\\w\\\\b - missing, assuming text.\",\"level\":34}\n{\"action\":\"add\",\"depotFile\":\"//depot/b\"}";
        assert_eq!(preview_opens(add), Some(Ok(true)));
        for no in [
            r#"{"data":"//depot/a - can't edit (already opened for add)","level":0}"#,
            r#"{"data":"//depot/a - can't add existing file","level":0}"#,
            r#"{"data":"C:\\w\\z - file(s) not on client.\n","generic":17,"severity":2}"#,
        ] {
            assert_eq!(preview_opens(no), None);
        }
        let outside = r#"{"data":"Path 'C:\\x' is not under client's root 'C:\\w'.\n","generic":3,"severity":3}"#;
        assert!(preview_opens(outside).unwrap().unwrap_err().contains("not under client's root"));
    }

    #[test]
    fn most_common_changelist() {
        assert_eq!(most_common_change(["12", "default", "12", "13"].into_iter()).as_deref(), Some("12"));
        assert_eq!(most_common_change(["default"].into_iter()).as_deref(), Some("default"));
        assert_eq!(most_common_change([].into_iter()), None);
    }

    #[test]
    fn statuses_and_types() {
        assert_eq!(status_of("edit"), Status::Modified);
        assert_eq!(status_of("move/add"), Status::Added);
        assert_eq!(status_of("delete"), Status::Deleted);
        assert!(is_binary_type("binary+l"));
        assert!(is_binary_type("ubinary"));
        assert!(!is_binary_type("text+k"));
        assert!(!is_binary_type("utf8"));
    }

    #[test]
    fn diff_split_by_local_path() {
        let text = "==== //depot/a.cpp#3 - C:\\ws\\a.cpp ====\n@@ -1 +1 @@\n-a\n+b\n==== //depot/b.h#1 - C:\\ws\\b.h ====\n@@ -2 +2 @@\n-c\n+d\n";
        let m = split_diff(text);
        assert_eq!(m.len(), 2);
        assert!(m[&normalize("C:/WS/a.cpp")].contains("+b"));
        assert!(m[&normalize("C:\\ws\\b.h")].starts_with("@@ -2"));
        let text = "--- //depot/a.cpp\t2026-02-11 16:15:40\n+++ C:\\ws\\a.cpp\n@@ -1 +1 @@\n-a\n+b\n--- //depot/b.h\t2026\n+++ C:\\ws\\b.h\n@@ -2 +2 @@\n--- x\n--- //y\n+z\n";
        let m = split_diff(text);
        assert_eq!(m.len(), 2);
        assert_eq!(m[&normalize("C:\\ws\\a.cpp")], "@@ -1 +1 @@\n-a\n+b\n");
        assert_eq!(m[&normalize("C:\\ws\\b.h")], "@@ -2 +2 @@\n--- x\n--- //y\n+z\n");
    }

    /// Lecture seule sur un vrai workspace : `CM_P4_TEST_DIR=<dossier> cargo test -- --ignored p4_live`.
    #[test]
    #[ignore]
    fn p4_live() {
        let dir = std::env::var("CM_P4_TEST_DIR").expect("CM_P4_TEST_DIR");
        let repo = detect(Path::new(&dir)).unwrap().expect("workspace p4");
        println!("{repo:?}");
        for cl in pending(&repo).unwrap() {
            let files = files(&repo, &cl.change, false).unwrap();
            println!("{} {:?} : {} fichier(s)", cl.change, cl.description, files.len());
            for f in files.iter().take(5) {
                println!("  {:?} {} binaire={} diff={}", f.status, f.path, f.binary, f.diff.as_deref().map(|d| d.lines().count()).unwrap_or(0));
            }
        }
    }

    /// Lecture seule sur le dépôt (écrit dans un dossier temporaire) :
    /// `CM_P4_TEST_DIR=<dossier> CM_P4_TEST_FILE=<chemin relatif d'un fichier synchronisé> cargo test -- --ignored p4_live_base_file`.
    #[test]
    #[ignore]
    fn p4_live_base_file() {
        let dir = std::env::var("CM_P4_TEST_DIR").expect("CM_P4_TEST_DIR");
        let rel = std::env::var("CM_P4_TEST_FILE").expect("CM_P4_TEST_FILE");
        let repo = detect(Path::new(&dir)).unwrap().expect("workspace p4");
        let tmp = tempfile::tempdir().unwrap();
        let dest = tmp.path().join("conv");
        let p = base_file(&repo, &rel, &dest).unwrap();
        println!("{}", p.display());
        assert!(p.file_name().unwrap().to_string_lossy().contains('#'));
        // Réécrit à chaque appel (le fichier rendu modifiable).
        std::fs::write(&p, b"x").unwrap();
        let p = base_file(&repo, &rel, &dest).unwrap();
        assert!(std::fs::metadata(&p).unwrap().len() > 1);
        assert!(base_file(&repo, "introuvable/rien.uasset", &dest).unwrap_err().contains("vcs.noBaseFile"));
    }

    #[test]
    fn description_replaced() {
        let form = "Change:\t42\n\nClient:\tws\n\nStatus:\tpending\n\nDescription:\n\t[Claude] ancien\n\tsuite\n\nFiles:\n\t//depot/a.cpp\t# edit\n";
        let out = set_description(form, "Nouveau titre\n\nCorps");
        assert!(out.contains("Description:\n\tNouveau titre\n\t\n\tCorps\n\nFiles:\n\t//depot/a.cpp"));
        assert!(!out.contains("ancien"));
        assert!(out.starts_with("Change:\t42"));
    }
}

#[cfg(test)]
mod live_cl {
    #[test]
    #[ignore]
    fn p4_live_changelist_of_files() {
        let dir = std::env::var("CM_P4_TEST_DIR").unwrap();
        let repo = super::detect(std::path::Path::new(&dir)).unwrap().unwrap();
        let t = std::env::var("CM_TRANSCRIPT").unwrap();
        println!("{:?}", crate::vcs::changelist::find(&repo, std::path::Path::new(&t)));
    }
}
