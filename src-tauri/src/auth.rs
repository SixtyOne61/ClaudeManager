//! Compte Anthropic de Claude Code : état, connexion, déconnexion (voir .scratch/compte/spec.md).
//!
//! Tout passe par `claude auth …` : l'app lit seulement ce que `claude auth status --json`
//! affiche (connecté, méthode, e-mail, organisation, offre), jamais un jeton.

use crate::pty::{build_argv, find_claude, LaunchSpec, Program, PtyInfo, PtyManager};
use crate::ui_error::ui_err;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::PathBuf;

/// Clé du terminal intégré de `claude auth login` (une seule connexion à la fois).
pub const LOGIN_KEY: &str = "auth-login";

/// État du compte, tel que `claude auth status --json` le donne (champs absents → `None`).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    #[serde(default)]
    pub logged_in: bool,
    #[serde(default)]
    pub auth_method: Option<String>,
    #[serde(default)]
    pub api_provider: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub org_name: Option<String>,
    #[serde(default)]
    pub subscription_type: Option<String>,
}

/// Lit la sortie de `claude auth status --json`. Un texte avant le JSON (avertissement de
/// Claude Code) est ignoré.
pub fn parse_status(stdout: &str) -> Option<AuthStatus> {
    let start = stdout.find('{')?;
    let end = stdout.rfind('}')?;
    serde_json::from_str(stdout.get(start..=end)?).ok()
}

/// Méthode de connexion choisie dans la fenêtre de connexion.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LoginMethod {
    /// Abonnement Claude (Pro, Max, Team, Enterprise).
    Claudeai,
    /// Anthropic Console (facturation à l'usage de l'API).
    Console,
    Sso,
}

/// Arguments de `claude` pour se connecter.
pub fn login_args(method: LoginMethod, email: Option<&str>) -> Vec<String> {
    let flag = match method {
        LoginMethod::Claudeai => "--claudeai",
        LoginMethod::Console => "--console",
        LoginMethod::Sso => "--sso",
    };
    let mut args = vec!["auth".to_string(), "login".to_string(), flag.to_string()];
    if let Some(e) = email.map(str::trim).filter(|e| !e.is_empty()) {
        args.push("--email".into());
        args.push(e.to_string());
    }
    args
}

fn claude() -> Result<PathBuf, String> {
    find_claude().ok_or_else(|| ui_err("pty.claudeMissing", json!({ "platform": if cfg!(windows) { "windows" } else { "other" } })))
}

/// Lance `claude <args>` sans fenêtre et attend sa fin.
fn run_claude(args: &[&str]) -> Result<std::process::Output, String> {
    let claude = claude()?;
    let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
    let argv = build_argv(&claude, &args);
    let rest: Vec<&str> = argv[1..].iter().map(String::as_str).collect();
    let home = dirs::home_dir().unwrap_or_else(std::env::temp_dir);
    crate::process::output(&argv[0], &rest, &home, None, None).map_err(|e| ui_err("auth.failed", json!({ "detail": e.to_string() })))
}

fn detail(out: &std::process::Output) -> String {
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    text.trim().to_string()
}

pub mod commands {
    use super::*;
    use tauri::{AppHandle, State};

    /// État du compte (`claude auth status --json`).
    #[tauri::command(async)]
    pub fn auth_status() -> Result<AuthStatus, String> {
        let out = run_claude(&["auth", "status", "--json"])?;
        // `auth status` sort avec un code non nul quand on n'est pas connecté : seul le JSON compte.
        parse_status(&String::from_utf8_lossy(&out.stdout)).ok_or_else(|| ui_err("auth.unreadable", json!({ "detail": detail(&out) })))
    }

    /// Déconnexion (`claude auth logout`).
    #[tauri::command(async)]
    pub fn auth_logout() -> Result<(), String> {
        let out = run_claude(&["auth", "logout"])?;
        if out.status.success() {
            Ok(())
        } else {
            Err(ui_err("auth.failed", json!({ "detail": detail(&out) })))
        }
    }

    /// Lance `claude auth login` dans un terminal intégré (clé [`LOGIN_KEY`]), relancé s'il
    /// tournait déjà. Pas de hooks ni de ligne d'état : ce n'est pas une conversation.
    #[tauri::command(async)]
    pub fn auth_login(
        app: AppHandle,
        ptys: State<PtyManager>,
        method: LoginMethod,
        email: Option<String>,
        cols: u16,
        rows: u16,
        on_output: tauri::ipc::Channel<crate::pty::PtyMessage>,
    ) -> Result<PtyInfo, String> {
        let argv = build_argv(&claude()?, &login_args(method, email.as_deref()));
        ptys.kill(LOGIN_KEY);
        let cwd = dirs::home_dir().unwrap_or_else(std::env::temp_dir).to_string_lossy().to_string();
        let output = Some(on_output);
        ptys.launch(&app, LaunchSpec { key: LOGIN_KEY.into(), cwd, program: Program::Raw(argv), cols, rows, headless: false, output })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_logged_in_status() {
        let s = parse_status(
            r#"{ "loggedIn": true, "authMethod": "claude.ai", "apiProvider": "firstParty", "email": "a@b.c",
                 "orgName": "Org", "subscriptionType": "team", "orgId": "x", "loginExpiresAt": "2027-01-13T04:11:55.254Z" }"#,
        )
        .unwrap();
        assert!(s.logged_in);
        assert_eq!(s.email.as_deref(), Some("a@b.c"));
        assert_eq!(s.org_name.as_deref(), Some("Org"));
        assert_eq!(s.subscription_type.as_deref(), Some("team"));
        assert_eq!(s.auth_method.as_deref(), Some("claude.ai"));
    }

    #[test]
    fn parses_logged_out_and_missing_fields() {
        let s = parse_status("Warning: something\n{\"loggedIn\": false}\n").unwrap();
        assert_eq!(s, AuthStatus::default());
        let s = parse_status(r#"{"loggedIn": false, "email": null}"#).unwrap();
        assert!(!s.logged_in && s.email.is_none());
    }

    #[test]
    fn rejects_unreadable_output() {
        assert!(parse_status("").is_none());
        assert!(parse_status("Not logged in").is_none());
        assert!(parse_status("{ broken").is_none());
    }

    #[test]
    fn builds_login_args() {
        assert_eq!(login_args(LoginMethod::Claudeai, None), ["auth", "login", "--claudeai"]);
        assert_eq!(login_args(LoginMethod::Console, Some("  ")), ["auth", "login", "--console"]);
        assert_eq!(login_args(LoginMethod::Sso, Some(" a@b.c ")), ["auth", "login", "--sso", "--email", "a@b.c"]);
    }
}
