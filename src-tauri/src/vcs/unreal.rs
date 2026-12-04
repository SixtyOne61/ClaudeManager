//! Méthode « éditeur Unreal ouvert » des outils de diff externes (ADR 0007) : le diff d'un
//! asset s'ouvre dans l'éditeur déjà lancé sur le projet du fichier, par le Python Remote
//! Execution du plugin PythonScriptPlugin (désactivé par défaut : Project Settings > Plugins >
//! Python > Enable Remote Execution, ou `bRemoteExecution=True` dans `Config/UserEngine.ini`).
//!
//! Protocole (`Engine/Plugins/Experimental/PythonScriptPlugin/Content/Python/remote_execution.py`
//! et `PythonScriptRemoteExecution.cpp`) : messages JSON `{version: 1, magic: "ue_py", type,
//! source, dest?, data?}`. Découverte en UDP multicast (239.0.0.1:6766, interface locale) :
//! `ping` → `pong` de chaque éditeur, avec son `project_root`. Puis `open_connection` avec un
//! port TCP local que l'éditeur rejoint ; on y envoie un `command` et on lit `command_result`.

use crate::ui_error::ui_err;
use serde_json::{json, Value};
use socket2::{Domain, Protocol, Socket, Type};
use std::io::{ErrorKind, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpListener, TcpStream, UdpSocket};
use std::path::Path;
use std::time::{Duration, Instant};

const GROUP: Ipv4Addr = Ipv4Addr::new(239, 0, 0, 1);
const PORT: u16 = 6766;
const LOCAL: Ipv4Addr = Ipv4Addr::LOCALHOST;
/// Temps laissé aux éditeurs pour répondre au `ping` (un éditeur occupé répond en retard).
pub const DISCOVERY_WAIT: Duration = Duration::from_secs(2);
/// Temps laissé à l'éditeur pour rejoindre notre port TCP.
const CONNECT_WAIT: Duration = Duration::from_secs(10);
/// Temps laissé au script pour charger l'ancienne version et ouvrir la fenêtre de diff.
const COMMAND_WAIT: Duration = Duration::from_secs(60);

const SCRIPT: &str = include_str!("unreal_diff.py");

/// Un éditeur qui a répondu au `ping`.
#[derive(Debug, Clone, PartialEq)]
pub struct Editor {
    pub node_id: String,
    pub project_root: String,
}

/// Résultat d'une tentative dans l'éditeur ouvert.
#[derive(Debug)]
pub enum Outcome {
    /// La fenêtre de diff est ouverte.
    Opened,
    /// Aucun éditeur du projet n'a répondu : à l'appelant de se replier sur la commande.
    NoEditor,
}

/// Ouvre le diff `old` → `new` (chemins absolus) dans l'éditeur Unreal ouvert dont le dossier
/// de projet contient `new`. Erreur : l'éditeur a répondu mais le script a échoué (sortie de
/// l'éditeur dans le message).
pub fn open(old: &Path, new: &Path) -> Result<Outcome, String> {
    let me = format!("claude-manager-{}-{}", std::process::id(), now_nanos());
    let udp = match multicast_socket() {
        Ok(s) => s,
        // Pas de multicast local (réseau désactivé…) : pas d'éditeur joignable.
        Err(_) => return Ok(Outcome::NoEditor),
    };
    let new_str = new.to_string_lossy().to_string();
    let Some(editor) = discover(&udp, &me, DISCOVERY_WAIT, |e| contains(&e.project_root, &new_str)) else {
        return Ok(Outcome::NoEditor);
    };
    let args = json!({ "old": old.to_string_lossy(), "new": new_str }).to_string();
    // Le littéral JSON d'une chaîne est aussi un littéral Python valide.
    let command = format!("import json as _cm_json\n_cm = _cm_json.loads({})\ndel _cm_json\n{SCRIPT}", serde_json::to_string(&args).unwrap());
    let result = run_command(&udp, &me, &editor.node_id, &command);
    let _ = send(&udp, &message("close_connection", &me, Some(&editor.node_id), None));
    let result = result?;
    if result.get("success").and_then(Value::as_bool) == Some(true) {
        return Ok(Outcome::Opened);
    }
    let output = result
        .get("output")
        .and_then(Value::as_array)
        .map(|lines| lines.iter().filter_map(|l| l.get("output").and_then(Value::as_str)).collect::<Vec<_>>().join("\n"))
        .unwrap_or_default();
    let detail = [output.trim(), result.get("result").and_then(Value::as_str).unwrap_or("").trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    Err(ui_err("vcs.unrealDiffFailed", json!({ "detail": detail })))
}

fn now_nanos() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0)
}

/// `path` est dans le dossier `root` (séparateurs `\` ou `/`, casse ignorée sous Windows).
fn contains(root: &str, path: &str) -> bool {
    let norm = |s: &str| {
        let s = s.replace('\\', "/");
        let s = s.trim_end_matches('/').to_string();
        if cfg!(windows) { s.to_lowercase() } else { s }
    };
    let (root, path) = (norm(root), norm(path));
    !root.is_empty() && path.len() > root.len() && path.starts_with(&root) && path.as_bytes()[root.len()] == b'/'
}

/// Socket UDP qui rejoint le groupe des éditeurs, partagée avec eux (`SO_REUSEADDR`, comme
/// le plugin et `remote_execution.py`).
fn multicast_socket() -> std::io::Result<UdpSocket> {
    let s = Socket::new(Domain::IPV4, Type::DGRAM, Some(Protocol::UDP))?;
    s.set_reuse_address(true)?;
    s.bind(&SocketAddr::V4(SocketAddrV4::new(LOCAL, PORT)).into())?;
    s.set_multicast_loop_v4(true)?;
    s.set_multicast_ttl_v4(0)?;
    s.set_multicast_if_v4(&LOCAL)?;
    s.join_multicast_v4(&GROUP, &LOCAL)?;
    let s: UdpSocket = s.into();
    s.set_read_timeout(Some(Duration::from_millis(200)))?;
    Ok(s)
}

fn message(kind: &str, source: &str, dest: Option<&str>, data: Option<Value>) -> Value {
    let mut m = json!({ "version": 1, "magic": "ue_py", "type": kind, "source": source });
    if let Some(d) = dest {
        m["dest"] = json!(d);
    }
    if let Some(d) = data {
        m["data"] = d;
    }
    m
}

fn send(udp: &UdpSocket, m: &Value) -> std::io::Result<usize> {
    udp.send_to(m.to_string().as_bytes(), SocketAddrV4::new(GROUP, PORT))
}

/// Message valide adressé à `me` (ou à tous), d'un autre que `me`.
fn parse_for(bytes: &[u8], me: &str) -> Option<Value> {
    let m: Value = serde_json::from_slice(bytes).ok()?;
    if m.get("version").and_then(Value::as_u64) != Some(1) || m.get("magic").and_then(Value::as_str) != Some("ue_py") {
        return None;
    }
    if m.get("source").and_then(Value::as_str) == Some(me) {
        return None;
    }
    match m.get("dest").and_then(Value::as_str) {
        Some(d) if d != me => None,
        _ => Some(m),
    }
}

/// Envoie des `ping` (toutes les 0,5 s) pendant au plus `wait`, et rend le premier éditeur
/// accepté par `wanted`.
fn discover(udp: &UdpSocket, me: &str, wait: Duration, wanted: impl Fn(&Editor) -> bool) -> Option<Editor> {
    let deadline = Instant::now() + wait;
    let mut next_ping = Instant::now();
    let mut buf = vec![0u8; 64 * 1024];
    while Instant::now() < deadline {
        if Instant::now() >= next_ping {
            let _ = send(udp, &message("ping", me, None, None));
            next_ping = Instant::now() + Duration::from_millis(500);
        }
        let n = match udp.recv(&mut buf) {
            Ok(n) => n,
            Err(_) => continue,
        };
        let Some(m) = parse_for(&buf[..n], me) else { continue };
        if m.get("type").and_then(Value::as_str) != Some("pong") {
            continue;
        }
        let editor = Editor {
            node_id: m.get("source").and_then(Value::as_str).unwrap_or_default().to_string(),
            project_root: m.pointer("/data/project_root").and_then(Value::as_str).unwrap_or_default().to_string(),
        };
        if wanted(&editor) {
            return Some(editor);
        }
    }
    None
}

/// Connexion de commande avec `node`, exécution de `command` (mode `ExecuteFile` : script de
/// plusieurs instructions) et lecture de `command_result`.
fn run_command(udp: &UdpSocket, me: &str, node: &str, command: &str) -> Result<Value, String> {
    let fail = |detail: String| ui_err("vcs.unrealDiffFailed", json!({ "detail": detail }));
    let listener = TcpListener::bind(SocketAddrV4::new(LOCAL, 0)).map_err(|e| fail(e.to_string()))?;
    listener.set_nonblocking(true).map_err(|e| fail(e.to_string()))?;
    let port = listener.local_addr().map_err(|e| fail(e.to_string()))?.port();
    let open = message("open_connection", me, Some(node), Some(json!({ "command_ip": LOCAL.to_string(), "command_port": port })));
    let deadline = Instant::now() + CONNECT_WAIT;
    let mut next_open = Instant::now();
    let mut stream: TcpStream = loop {
        if Instant::now() >= next_open {
            let _ = send(udp, &open);
            next_open = Instant::now() + Duration::from_secs(2);
        }
        match listener.accept() {
            Ok((s, _)) => break s,
            Err(e) if e.kind() == ErrorKind::WouldBlock && Instant::now() < deadline => std::thread::sleep(Duration::from_millis(50)),
            Err(e) if e.kind() == ErrorKind::WouldBlock => return Err(fail("the Unreal editor did not open the command connection".into())),
            Err(e) => return Err(fail(e.to_string())),
        }
    };
    stream.set_nonblocking(false).map_err(|e| fail(e.to_string()))?;
    stream.set_read_timeout(Some(Duration::from_millis(500))).map_err(|e| fail(e.to_string()))?;
    let cmd = message("command", me, Some(node), Some(json!({ "command": command, "unattended": true, "exec_mode": "ExecuteFile" })));
    stream.write_all(cmd.to_string().as_bytes()).map_err(|e| fail(e.to_string()))?;
    // La réponse arrive d'un bloc ou en plusieurs morceaux : on lit jusqu'à un JSON complet.
    let deadline = Instant::now() + COMMAND_WAIT;
    let mut data = Vec::new();
    let mut buf = [0u8; 8192];
    loop {
        match stream.read(&mut buf) {
            Ok(0) => return Err(fail("the Unreal editor closed the command connection".into())),
            Ok(n) => {
                data.extend_from_slice(&buf[..n]);
                if let Some(m) = parse_for(&data, me) {
                    if m.get("type").and_then(Value::as_str) == Some("command_result") {
                        return Ok(m.get("data").cloned().unwrap_or(Value::Null));
                    }
                    data.clear();
                }
            }
            Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) && Instant::now() < deadline => {}
            Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                return Err(fail("no answer from the Unreal editor".into()))
            }
            Err(e) => return Err(fail(e.to_string())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contains_matches_project_folder_only() {
        assert!(contains("C:/P/Powerz/", r"C:\P\Powerz\Content\BP.uasset"));
        assert!(contains("C:/P/Powerz", "C:/P/Powerz/Plugins/X/Content/BP.uasset"));
        assert!(!contains("C:/P/Powerz/", "C:/P/PowerzOther/Content/BP.uasset"));
        assert!(!contains("C:/P/Powerz/", "C:/P/Powerz"));
        assert!(!contains("", "C:/P/BP.uasset"));
        assert_eq!(contains("C:/p/powerz/", "C:/P/Powerz/BP.uasset"), cfg!(windows));
    }

    #[test]
    fn parse_for_filters_own_and_foreign_messages() {
        let m = |v: Value| v.to_string().into_bytes();
        assert!(parse_for(&m(message("pong", "ue", Some("me"), None)), "me").is_some());
        assert!(parse_for(&m(message("pong", "ue", None, None)), "me").is_some());
        assert!(parse_for(&m(message("pong", "ue", Some("other"), None)), "me").is_none());
        assert!(parse_for(&m(message("ping", "me", None, None)), "me").is_none());
        assert!(parse_for(&m(json!({ "version": 2, "magic": "ue_py", "type": "pong", "source": "ue" })), "me").is_none());
        assert!(parse_for(b"{\"version\":1", "me").is_none());
    }

    /// Contre un vrai éditeur ouvert (Remote Execution actif) : `CM_UE_OLD` (copie `nom#rev`)
    /// et `CM_UE_NEW` (fichier du projet), puis `cargo test --lib live_editor -- --ignored`.
    #[test]
    #[ignore]
    fn live_editor_opens_diff() {
        let old = std::env::var("CM_UE_OLD").expect("CM_UE_OLD");
        let new = std::env::var("CM_UE_NEW").expect("CM_UE_NEW");
        let start = Instant::now();
        let outcome = open(Path::new(&old), Path::new(&new)).unwrap();
        assert!(matches!(outcome, Outcome::Opened), "{outcome:?}");
        eprintln!("diff ouvert en {:?}", start.elapsed());
        // Un fichier hors de tout projet ouvert : aucun éditeur ne correspond.
        assert!(matches!(open(Path::new(&old), Path::new(r"C:\Nulle\Part\X.uasset")).unwrap(), Outcome::NoEditor));
    }

    /// Le littéral passé à Python garde les chemins Windows tels quels.
    #[test]
    fn args_literal_is_valid_json_string() {
        let args = json!({ "old": r#"C:\T\a b\BP#12.uasset"#, "new": r#"C:\P\"q".uasset"# }).to_string();
        let lit = serde_json::to_string(&args).unwrap();
        let back: String = serde_json::from_str(&lit).unwrap();
        let v: Value = serde_json::from_str(&back).unwrap();
        assert_eq!(v["old"], r#"C:\T\a b\BP#12.uasset"#);
    }
}
