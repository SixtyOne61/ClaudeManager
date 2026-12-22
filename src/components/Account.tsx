// Compte Anthropic (voir src/account.ts) : onglet Réglages › Compte, bandeau « Non connecté »
// de la barre latérale, et fenêtre de connexion habillée autour de `claude auth login`.

import { useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { Check, Copy, ExternalLink, LogIn, RotateCcw } from "lucide-react";
import { errorMessage } from "../api";
import { authApi, closeLogin, LOGIN_KEY, loginStep, logout, openLogin, planLabel, refreshAccount, useAccount, useLoginOpen, type LoginMethod } from "../account";
import { t } from "../i18n";
import { ptyApi, subscribePty } from "../pty";
import { Modal } from "./Dialogs";

/** Panneau Réglages › Compte. */
export function AccountSettings() {
  const { status, error, loading } = useAccount();
  useEffect(() => void refreshAccount(), []);
  const rows: [string, string | null][] = status?.loggedIn
    ? [
        [t("account.email"), status.email],
        [t("account.org"), status.orgName],
        [t("account.plan"), planLabel(status)],
      ]
    : [];
  return (
    <>
      <h3 className="settings-heading">{t("settings.tab.account")}</h3>
      <p className="settings-help">{t("account.help")}</p>
      {error && <div className="account-error">{error}</div>}
      {status && (
        <div className="account-card">
          <div className={"account-state" + (status.loggedIn ? " in" : " out")}>
            {status.loggedIn ? t("account.loggedIn") : t("account.loggedOut")}
          </div>
          {rows.filter(([, v]) => v).map(([k, v]) => (
            <div key={k} className="account-row">
              <span>{k}</span>
              <span>{v}</span>
            </div>
          ))}
        </div>
      )}
      <div className="settings-inline-actions account-actions">
        {status?.loggedIn ? (
          <>
            <button type="button" className="btn small" onClick={() => void logout()}>
              {t("account.logout.button")}
            </button>
            <button type="button" className="btn small ghost" onClick={openLogin}>
              {t("account.switch")}
            </button>
          </>
        ) : (
          <button type="button" className="btn small primary" onClick={openLogin} disabled={!status && !error}>
            {t("account.login.button")}
          </button>
        )}
        <button type="button" className="btn small ghost" onClick={() => void refreshAccount()} disabled={loading} title={t("account.refresh")}>
          <RotateCcw size={12} />
        </button>
      </div>
    </>
  );
}

/** Bandeau de la barre latérale, seulement quand Claude Code n'est pas connecté. */
export function SignedOutBanner() {
  const { status } = useAccount();
  if (!status || status.loggedIn) return null;
  return (
    <button className="signed-out-banner" onClick={openLogin} title={t("account.banner.hint")}>
      <LogIn size={14} /> <span>{t("account.banner.text")}</span>
    </button>
  );
}

/** Fenêtre de connexion, affichée une fois par l'app (ouverte par `openLogin`). */
export function LoginHost() {
  return useLoginOpen() ? <LoginDialog /> : null;
}

type Phase = { kind: "choose" } | { kind: "running" } | { kind: "done" } | { kind: "failed"; message: string | null };

/** Largeur du terminal caché : assez pour que Claude Code ne coupe pas le lien sur deux lignes. */
const HIDDEN_COLS = 400;
const ROWS = 24;

function LoginDialog() {
  const [method, setMethod] = useState<LoginMethod>("claudeai");
  const [email, setEmail] = useState("");
  const [phase, setPhase] = useState<Phase>({ kind: "choose" });
  const [output, setOutput] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [showTerminal, setShowTerminal] = useState(false);
  const [copied, setCopied] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<{ term: Terminal; fit: FitAddon } | null>(null);
  const urlRef = useRef<string | null>(null);
  const outputRef = useRef("");

  const step = loginStep(output);
  // Le premier lien complet est gardé : une fois le terminal affiché, Claude Code redessine à
  // la nouvelle largeur et peut couper le lien.
  if (step.url && !urlRef.current) urlRef.current = step.url;
  const url = urlRef.current;

  // Terminal (caché par défaut) : reçoit la sortie, répond aux questions de la console, et
  // sert au clavier si Claude Code demande quelque chose que la fenêtre ne connaît pas.
  useEffect(() => {
    const term = new Terminal({
      cols: HIDDEN_COLS,
      rows: ROWS,
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
      fontSize: 12,
      scrollback: 2000,
      theme: { background: "#0b0d11", foreground: "#e6e8ee", cursor: "#d97757", selectionBackground: "#3a4256" },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current!);
    termRef.current = { term, fit };
    const dataSub = term.onData((d) => void ptyApi.write(LOGIN_KEY, d).catch(() => {}));
    const resizeSub = term.onResize(({ cols, rows }) => void ptyApi.resize(LOGIN_KEY, cols, rows).catch(() => {}));
    let off: (() => void) | null = null;
    subscribePty(LOGIN_KEY, {
      onData: (d) => {
        term.write(d);
        outputRef.current += d;
        setOutput(outputRef.current);
      },
      onExit: (exitCode) => {
        void refreshAccount();
        const ok = exitCode === 0 || loginStep(outputRef.current).success;
        setPhase(ok ? { kind: "done" } : { kind: "failed", message: null });
        if (!ok) setShowTerminal(true);
      },
    }).then((f) => (off = f));
    return () => {
      off?.();
      dataSub.dispose();
      resizeSub.dispose();
      term.dispose();
      termRef.current = null;
      void ptyApi.kill(LOGIN_KEY).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!showTerminal || !termRef.current) return;
    const { fit } = termRef.current;
    const refit = () => {
      try {
        fit.fit();
      } catch {
        /* masqué */
      }
    };
    refit();
    const ro = new ResizeObserver(refit);
    ro.observe(hostRef.current!);
    return () => ro.disconnect();
  }, [showTerminal]);

  const start = () => {
    urlRef.current = null;
    outputRef.current = "";
    setOutput("");
    setCode("");
    setCodeSent(false);
    termRef.current?.term.reset();
    termRef.current?.term.resize(HIDDEN_COLS, ROWS);
    setShowTerminal(false);
    setPhase({ kind: "running" });
    authApi.login(method, email.trim() || null, HIDDEN_COLS, ROWS).catch((e) => setPhase({ kind: "failed", message: errorMessage(e) }));
  };

  const sendCode = () => {
    const c = code.trim();
    if (!c) return;
    ptyApi
      .write(LOGIN_KEY, c + "\r")
      .then(() => setCodeSent(true))
      .catch((e) => setPhase({ kind: "failed", message: errorMessage(e) }));
  };

  const copy = () => {
    if (!url) return;
    navigator.clipboard
      ?.writeText(url)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      })
      .catch(() => {});
  };

  const methods: { id: LoginMethod; label: string; help: string }[] = [
    { id: "claudeai", label: t("account.method.claudeai"), help: t("account.method.claudeaiHelp") },
    { id: "console", label: t("account.method.console"), help: t("account.method.consoleHelp") },
    { id: "sso", label: t("account.method.sso"), help: t("account.method.ssoHelp") },
  ];

  return (
    <Modal title={t("account.login.title")} onClose={closeLogin} className="login-modal">
      {phase.kind === "choose" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            start();
          }}
        >
          <div className="login-methods" role="radiogroup">
            {methods.map((m) => (
              <label key={m.id} className={"login-method" + (method === m.id ? " selected" : "")}>
                <input type="radio" name="login-method" checked={method === m.id} onChange={() => setMethod(m.id)} />
                <span>
                  <strong>{m.label}</strong>
                  <small>{m.help}</small>
                </span>
              </label>
            ))}
          </div>
          <label className="field">
            <span>{t("account.login.emailLabel")}</span>
            <input type="email" value={email} placeholder={t("account.login.emailPlaceholder")} onChange={(e) => setEmail(e.target.value)} spellCheck={false} />
          </label>
          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={closeLogin}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="btn primary" autoFocus>
              {t("account.login.start")}
            </button>
          </div>
        </form>
      )}

      {phase.kind === "running" && (
        <div className="login-steps">
          <p className="modal-text">{url ? t("account.login.browser") : t("account.login.starting")}</p>
          {url && (
            <div className="login-link">
              <button type="button" className="btn small" onClick={() => void openUrl(url).catch(() => {})}>
                <ExternalLink size={12} /> {t("account.login.openLink")}
              </button>
              <button type="button" className="btn small ghost" onClick={copy}>
                {copied ? <Check size={12} /> : <Copy size={12} />} {t("account.login.copyLink")}
              </button>
            </div>
          )}
          {step.codePrompt && (
            <form
              className="login-code"
              onSubmit={(e) => {
                e.preventDefault();
                sendCode();
              }}
            >
              <label className="field">
                <span>{t("account.login.codeLabel")}</span>
                <input value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} autoComplete="off" />
                <small>{codeSent ? t("account.login.codeSent") : t("account.login.codeHint")}</small>
              </label>
              <button type="submit" className="btn small primary" disabled={!code.trim()}>
                {t("account.login.sendCode")}
              </button>
            </form>
          )}
        </div>
      )}

      {phase.kind === "done" && <p className="modal-text login-done">{t("account.login.done")}</p>}
      {phase.kind === "failed" && <p className="modal-text login-failed">{phase.message ?? t("account.login.failed")}</p>}

      <div className={"login-terminal" + (showTerminal && phase.kind !== "choose" ? "" : " hidden")} ref={hostRef} />

      {phase.kind !== "choose" && (
        <div className="modal-actions">
          <button type="button" className="btn ghost small login-toggle" onClick={() => setShowTerminal((s) => !s)}>
            {showTerminal ? t("account.login.hideTerminal") : t("account.login.showTerminal")}
          </button>
          {phase.kind === "failed" && (
            <button type="button" className="btn" onClick={() => setPhase({ kind: "choose" })}>
              {t("account.login.retry")}
            </button>
          )}
          <button type="button" className={"btn" + (phase.kind === "done" ? " primary" : " ghost")} onClick={closeLogin}>
            {phase.kind === "running" ? t("common.cancel") : t("common.close")}
          </button>
        </div>
      )}
    </Modal>
  );
}
