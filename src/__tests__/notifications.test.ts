import { describe, expect, it } from "vitest";
import type { Activity, ActivityKind, ActivityState } from "../activity";
import type { Config } from "../api";
import { notificationBodyKey, notificationFor, notificationSettings, type NotifyContext } from "../notifications";

const act = (state: ActivityState, kind: ActivityKind): Activity => ({ sessionId: "s1", state, kind, event: "Test", at: 0 });
const running = act("running", "tool");
const turn = act("waiting", "turn");
const permission = act("waiting", "permission");
const question = act("waiting", "question");
const error = act("waiting", "error");
const launched = act("waiting", "start");

const ctx = (patch: Partial<NotifyContext> = {}): NotifyContext => ({
  settings: { enabled: true, turnEnd: true, actionRequired: true },
  watched: false,
  appDriven: false,
  silent: false,
  ...patch,
});

describe("notificationSettings", () => {
  it("active tout par défaut (vieux fichier sans les champs)", () => {
    expect(notificationSettings({} as Config)).toEqual({ enabled: true, turnEnd: true, actionRequired: true });
    expect(notificationSettings(null)).toEqual({ enabled: true, turnEnd: true, actionRequired: true });
  });
  it("lit les réglages coupés", () => {
    const cfg = { notificationsEnabled: false, notifyTurnEnd: false, notifyActionRequired: true } as Config;
    expect(notificationSettings(cfg)).toEqual({ enabled: false, turnEnd: false, actionRequired: true });
  });
});

describe("notificationFor", () => {
  it("signale la fin d'un tour et l'action requise", () => {
    expect(notificationFor(running, turn, ctx())).toBe("turnEnd");
    expect(notificationFor(running, permission, ctx())).toBe("action");
    expect(notificationFor(running, question, ctx())).toBe("action");
    expect(notificationFor(running, error, ctx())).toBe("action");
    expect(notificationFor(launched, permission, ctx())).toBe("action");
  });

  it("une seule notification par changement d'état", () => {
    // Notification d'inactivité après la fin du tour : toujours « à toi ».
    expect(notificationFor(turn, act("waiting", "turn"), ctx())).toBeNull();
    // Permission puis question : toujours « action requise ».
    expect(notificationFor(permission, question, ctx())).toBeNull();
    expect(notificationFor(running, running, ctx())).toBeNull();
  });

  it("rien au lancement, à la fermeture, après une permission ni au rechargement", () => {
    expect(notificationFor(null, launched, ctx())).toBeNull();
    expect(notificationFor(null, permission, ctx())).toBeNull();
    expect(notificationFor(turn, null, ctx())).toBeNull();
    expect(notificationFor(permission, turn, ctx())).toBeNull();
    expect(notificationFor(running, launched, ctx())).toBeNull();
  });

  it("rien quand l'utilisateur regarde la conversation", () => {
    expect(notificationFor(running, turn, ctx({ watched: true }))).toBeNull();
    expect(notificationFor(running, permission, ctx({ watched: true }))).toBeNull();
  });

  it("tours tapés par l'app : pas de fin de tour, mais toujours l'action requise", () => {
    expect(notificationFor(running, turn, ctx({ appDriven: true }))).toBeNull();
    expect(notificationFor(running, permission, ctx({ appDriven: true }))).toBe("action");
  });

  it("analyse de fin de conversation : jamais", () => {
    expect(notificationFor(running, turn, ctx({ silent: true }))).toBeNull();
    expect(notificationFor(running, permission, ctx({ silent: true }))).toBeNull();
  });

  it("respecte les réglages", () => {
    const off = { enabled: false, turnEnd: true, actionRequired: true };
    expect(notificationFor(running, turn, ctx({ settings: off }))).toBeNull();
    expect(notificationFor(running, permission, ctx({ settings: off }))).toBeNull();
    const noTurn = { enabled: true, turnEnd: false, actionRequired: true };
    expect(notificationFor(running, turn, ctx({ settings: noTurn }))).toBeNull();
    expect(notificationFor(running, permission, ctx({ settings: noTurn }))).toBe("action");
    const noAction = { enabled: true, turnEnd: true, actionRequired: false };
    expect(notificationFor(running, permission, ctx({ settings: noAction }))).toBeNull();
    expect(notificationFor(running, turn, ctx({ settings: noAction }))).toBe("turnEnd");
  });
});

describe("notificationBodyKey", () => {
  it("texte selon la raison de l'état", () => {
    expect(notificationBodyKey(turn)).toBe("app.notification.turnEnd");
    expect(notificationBodyKey(permission)).toBe("app.notification.permission");
    expect(notificationBodyKey(question)).toBe("app.notification.question");
    expect(notificationBodyKey(error)).toBe("app.notification.error");
  });
});
