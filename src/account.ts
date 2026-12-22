// Compte Anthropic de Claude Code (voir .scratch/compte/spec.md, backend : src-tauri/src/auth.rs).
//
// - useAccount()            état du compte (null tant qu'il n'a pas été lu), erreur de lecture
// - currentAccount()        le même état, hors composant
// - refreshAccount()        relit `claude auth status` (démarrage, Réglages › Compte, après connexion)
// - logout()                déconnexion après confirmation
// - openLogin() / useLoginOpen() / closeLogin()   fenêtre de connexion, affichée une fois par App
// - loginStep(sortie)       où en est `claude auth login`, d'après sa sortie (fonction pure)
//
// L'app ne lit que ce que `claude auth status` affiche, jamais un jeton.

import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { errorMessage } from "./api";
import { getActivities, interruptionWarning } from "./activity";
import { confirmWarning } from "./confirm";
import { t } from "./i18n";
import { outputChannel, type PtyInfo } from "./pty";

export interface AuthStatus {
  loggedIn: boolean;
  /** `claude.ai`, `console`… (texte de Claude Code). */
  authMethod: string | null;
  apiProvider: string | null;
  email: string | null;
  orgName: string | null;
  /** `pro`, `max`, `team`, `enterprise`… */
  subscriptionType: string | null;
}

export type LoginMethod = "claudeai" | "console" | "sso";

/** Clé du terminal intégré de `claude auth login` (`LOGIN_KEY` dans auth.rs). */
export const LOGIN_KEY = "auth-login";

export const authApi = {
  status: () => invoke<AuthStatus>("auth_status"),
  logout: () => invoke<void>("auth_logout"),
  login: (method: LoginMethod, email: string | null, cols: number, rows: number) =>
    invoke<PtyInfo>("auth_login", { method, email, cols, rows, onOutput: outputChannel(LOGIN_KEY) }),
};

interface AccountState {
  status: AuthStatus | null;
  error: string | null;
  loading: boolean;
}

let state: AccountState = { status: null, error: null, loading: false };
let loginOpen = false;
const listeners = new Set<() => void>();

function set(patch: Partial<AccountState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** État du compte connu à cet instant (hors composant : palette de commandes). */
export const currentAccount = (): AuthStatus | null => state.status;

export function useAccount(): AccountState {
  return useSyncExternalStore(subscribe, () => state);
}

let pending: Promise<void> | null = null;

export function refreshAccount(): Promise<void> {
  if (pending) return pending;
  set({ loading: true });
  pending = authApi
    .status()
    .then((status) => set({ status, error: null, loading: false }))
    .catch((e) => set({ error: errorMessage(e), loading: false }))
    .finally(() => (pending = null));
  return pending;
}

/** Déconnexion, après confirmation (qui signale les agents au travail). Vrai si faite. */
export async function logout(): Promise<boolean> {
  const busy = [...getActivities().values()].filter((a) => interruptionWarning(a)).length;
  const ok = await confirmWarning(t("account.logout.confirm", { busy }), t("account.logout.title"), t("account.logout.ok"));
  if (!ok) return false;
  try {
    await authApi.logout();
  } catch (e) {
    set({ error: errorMessage(e) });
    return false;
  } finally {
    await refreshAccount();
  }
  return true;
}

export function openLogin() {
  loginOpen = true;
  listeners.forEach((l) => l());
}

export function closeLogin() {
  loginOpen = false;
  listeners.forEach((l) => l());
}

export function useLoginOpen(): boolean {
  return useSyncExternalStore(subscribe, () => loginOpen);
}

/** Libellé de l'offre (`team` → « Team »), ou de la méthode si l'offre est inconnue. */
export function planLabel(s: AuthStatus): string | null {
  const plan = s.subscriptionType?.trim();
  if (plan) return plan.charAt(0).toUpperCase() + plan.slice(1);
  return s.authMethod ?? null;
}

export interface LoginStep {
  /** Lien de connexion affiché par Claude Code (pour l'ouvrir ou le copier). */
  url: string | null;
  /** Claude Code attend un code collé depuis le navigateur. */
  codePrompt: boolean;
  /** « Login successful. » affiché. */
  success: boolean;
}

/** Séquences OSC (titre, lien `ESC ] 8 ;; url BEL`) puis CSI (couleurs, curseur). */
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const CSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const OSC8_LINK = /\x1b\]8;[^;\x07\x1b]*;(https?:\/\/[^\x07\x1b]+)(?:\x07|\x1b\\)/g;
/** Une URL suivie d'un blanc : une URL coupée en fin de lecture n'est pas encore prise. */
const URL_IN_TEXT = /https?:\/\/[^\s"'<>│]+(?=\s)/g;

export function stripAnsi(s: string): string {
  return s.replace(OSC, "").replace(CSI, "").replace(/\x1b[()][0-9A-B]|\x1b[=>78]/g, "");
}

/** Où en est `claude auth login`, d'après toute sa sortie reçue jusqu'ici. */
export function loginStep(output: string): LoginStep {
  const links = [...output.matchAll(OSC8_LINK)].map((m) => m[1]);
  const text = stripAnsi(output);
  const urls = links.length ? links : [...text.matchAll(URL_IN_TEXT)].map((m) => m[0]);
  return {
    url: urls.find((u) => !/^https?:\/\/(localhost|127\.0\.0\.1)\b/.test(u)) ?? null,
    codePrompt: /paste (the )?code here/i.test(text),
    success: /login successful/i.test(text),
  };
}
