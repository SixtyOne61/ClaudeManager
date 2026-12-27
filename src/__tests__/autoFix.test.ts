import { describe, expect, it } from "vitest";
import type { Activity } from "../activity";
import type { TurnCheckState, TurnChecks, TurnUnchecked } from "../api";
import { autoFixDecision, autoFixSettings, type AutoFixContext } from "../autoFix";

const turn = (state: TurnChecks["state"], ...states: TurnCheckState[]): TurnChecks => ({
  sessionId: "s",
  at: 1,
  state,
  results: states.map((s) => ({ command: "npm test", dir: "", state: s, code: null, output: "" })),
});
const unchecked = (changed: boolean): TurnUnchecked => ({ sessionId: "s", at: 1, changed });
const activity = (more: Partial<Activity> = {}): Activity => ({ sessionId: "s", state: "waiting", kind: "turn", event: "Stop", at: 1, ...more });
const ctx = (more: Partial<AutoFixContext> = {}): AutoFixContext => ({
  settings: { enabled: true, max: 2 },
  sent: 0,
  activity: activity(),
  editing: false,
  draft: false,
  sharedFolder: false,
  ...more,
});

const failed = turn("failed", "failed", "passed");
const send = { action: "send" };
const stop = (cause: string) => ({ action: "stop", cause });

describe("réglage", () => {
  it("coupé par défaut, et avec les vérifications du projet", () => {
    expect(autoFixSettings({ enabled: true, items: [] })).toEqual({ enabled: false, max: 2 });
    expect(autoFixSettings({ enabled: true, items: [], autoFix: true, autoFixMax: 4 })).toEqual({ enabled: true, max: 4 });
    expect(autoFixSettings({ enabled: false, items: [], autoFix: true }).enabled).toBe(false);
  });

  it("nombre d'envois ramené dans les bornes", () => {
    expect(autoFixSettings({ enabled: true, items: [], autoFixMax: 0 }).max).toBe(1);
    expect(autoFixSettings({ enabled: true, items: [], autoFixMax: 12 }).max).toBe(5);
  });
});

describe("conditions d'envoi", () => {
  it("un échec part à Claude, jusqu'au nombre maximal d'envois", () => {
    expect(autoFixDecision(failed, ctx())).toEqual(send);
    expect(autoFixDecision(failed, ctx({ sent: 1 }))).toEqual(send);
    expect(autoFixDecision(failed, ctx({ sent: 2 }))).toEqual(stop("max"));
  });

  it("option active", () => {
    expect(autoFixDecision(failed, ctx({ settings: { enabled: false, max: 2 } }))).toEqual(stop("disabled"));
  });

  it("aucune vérification arrêtée après 10 minutes", () => {
    expect(autoFixDecision(turn("failed", "failed", "timedOut"), ctx())).toEqual(stop("timedOut"));
  });

  it("conversation à toi après une fin de tour normale", () => {
    // Notification d'inactivité pendant des vérifications longues : toujours à toi.
    expect(autoFixDecision(failed, ctx({ activity: activity({ event: "Notification", detail: "idle_prompt" }) }))).toEqual(send);
    const others: (Activity | null)[] = [
      null,
      activity({ state: "running", kind: "tool", event: "PreToolUse" }),
      activity({ kind: "permission", event: "PermissionRequest" }),
      activity({ kind: "question", event: "PermissionRequest" }),
      activity({ kind: "start", event: "SessionStart" }),
      activity({ event: "Interrupt" }),
      activity({ background: true }),
    ];
    for (const a of others) expect(autoFixDecision(failed, ctx({ activity: a })), JSON.stringify(a)).toEqual(stop("notYours"));
    expect(autoFixDecision(failed, ctx({ editing: true }))).toEqual(stop("notYours"));
  });

  it("zone de saisie vide, et dossier à elle seule", () => {
    expect(autoFixDecision(failed, ctx({ draft: true }))).toEqual(stop("draft"));
    expect(autoFixDecision(failed, ctx({ sharedFolder: true }))).toEqual(stop("sharedFolder"));
  });
});

describe("causes d'arrêt", () => {
  it("vérifications réussies, même au dernier envoi", () => {
    expect(autoFixDecision(turn("passed", "passed"), ctx({ sent: 2 }))).toEqual(stop("passed"));
  });

  it("aucun fichier modifié", () => {
    expect(autoFixDecision(unchecked(false), ctx({ sent: 1 }))).toEqual(stop("unchanged"));
  });

  it("vérifications coupées pendant une correction : rien n'est relancé", () => {
    const off = { enabled: false, max: 2 };
    for (const changed of [true, false]) expect(autoFixDecision(unchecked(changed), ctx({ sent: 1, settings: off }))).toEqual(stop("disabled"));
  });

  it("commande impossible à lancer, ou échec envoyé qui n'est pas relancé", () => {
    expect(autoFixDecision(turn("failed", "failed", "notRunnable"), ctx())).toEqual(stop("notRunnable"));
    expect(autoFixDecision(unchecked(true), ctx({ sent: 1 }))).toEqual(stop("notRunnable"));
    // Script changé pendant les vérifications : suspendue, l'utilisateur n'a rien interrompu.
    expect(autoFixDecision({ ...turn("failed", "failed", "cancelled"), missed: true }, ctx())).toEqual(stop("notRunnable"));
    // Le reste réussit, mais on ne sait pas si l'échec est corrigé.
    expect(autoFixDecision({ ...turn("passed", "passed"), missed: true }, ctx({ sent: 1 }))).toEqual(stop("notRunnable"));
  });

  it("vérifications interrompues, y compris après un premier échec", () => {
    expect(autoFixDecision(turn("cancelled", "passed", "cancelled"), ctx())).toEqual(stop("interrupted"));
    expect(autoFixDecision(turn("failed", "failed", "cancelled"), ctx())).toEqual(stop("interrupted"));
  });

  it("limite d'utilisation ou erreur d'API", () => {
    expect(autoFixDecision(failed, ctx({ activity: activity({ kind: "error", event: "StopFailure" }) }))).toEqual(stop("error"));
  });

  it("rien à décider pendant les vérifications", () => {
    expect(autoFixDecision(turn("waiting", "pending"), ctx())).toBeNull();
    expect(autoFixDecision(turn("running", "failed", "running"), ctx())).toBeNull();
  });
});
