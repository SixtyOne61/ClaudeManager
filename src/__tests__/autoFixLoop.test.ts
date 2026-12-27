// Boucle de correction automatique (src/autoFixLoop.ts), pilotée par les évènements du backend.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Activity } from "../activity";
import type { TurnCheckState, TurnChecks } from "../api";
import { getAutoFix, interruptAutoFix, isAutoFixing, noteTerminalInput, noteUserMessage, haltAutoFix, registerAutoFix, type AutoFixPort } from "../autoFixLoop";
import { errorsToSend } from "../checks";
import { bannerText } from "../components/ChecksBanner";

const mocks = vi.hoisted(() => ({
  events: new Map<string, ((e: { payload: unknown }) => void)[]>(),
  api: { turnChecksDismiss: vi.fn(), turnChecksCancel: vi.fn(), turnChecksList: async () => [] },
  sendInterrupt: vi.fn(),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, f: (e: { payload: unknown }) => void) => {
    mocks.events.set(name, [...(mocks.events.get(name) ?? []), f]);
    return () => {};
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => [] }));
vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), api: mocks.api }));
vi.mock("../conversation", async (importOriginal) => ({ ...(await importOriginal<typeof import("../conversation")>()), sendInterrupt: mocks.sendInterrupt }));

const emit = (name: string, payload: unknown) => mocks.events.get(name)?.forEach((f) => f({ payload }));
const flush = () => new Promise((r) => setTimeout(r, 0));
/** Horloge des hooks, un peu après « maintenant » à chaque évènement. */
let clock = 0;
const activity = (state: Activity["state"], kind: Activity["kind"], more: Partial<Activity> = {}) =>
  emit("conversation-activity", { sessionId: "s", activity: { sessionId: "s", state, kind, event: "Test", at: ++clock, ...more } });
const works = () => activity("running", "prompt");
const ends = (more: Partial<Activity> = {}) => activity("waiting", "turn", { event: "Stop", ...more });

function checks(state: TurnChecks["state"], ...states: TurnCheckState[]): TurnChecks {
  return { sessionId: "s", at: clock, state, results: states.map((s) => ({ command: "npm test", dir: "", state: s, code: 1, output: "boom" })) };
}
async function result(c: TurnChecks) {
  emit("turn-checks-changed", { sessionId: "s", checks: c });
  await flush();
}
/** Un tour, puis le résultat de ses vérifications. */
async function turn(state: "passed" | "failed") {
  works();
  ends();
  await result(checks("running", "running"));
  await result(checks(state, state));
}
const unchanged = () => unchecked(false);
async function unchecked(changed: boolean) {
  works();
  ends();
  emit("turn-unchecked", { sessionId: "s", at: clock, changed });
  await flush();
}

type Context = NonNullable<ReturnType<AutoFixPort["context"]>>;
let context: Context | null;
const send = vi.fn<(text: string) => Promise<void>>();
let close = () => {};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.api.turnChecksDismiss.mockResolvedValue(undefined);
  mocks.api.turnChecksCancel.mockResolvedValue(undefined);
  mocks.sendInterrupt.mockResolvedValue(undefined);
  send.mockReset().mockResolvedValue(undefined);
  clock = Date.now() + 1000;
  context = { settings: { enabled: true, max: 2 }, editing: false, draft: false, sharedFolder: false };
  close = registerAutoFix("s", { context: () => context, send });
  activity("waiting", "start");
});
afterEach(() => {
  close();
  emit("conversation-activity", { sessionId: "s", activity: null });
});

describe("boucle", () => {
  it("réussite au deuxième essai", async () => {
    await turn("failed");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(errorsToSend(checks("failed", "failed")));
    expect(mocks.api.turnChecksDismiss).toHaveBeenCalledWith("s", true);
    expect(getAutoFix("s")).toEqual({ phase: "fixing", sent: 1, max: 2 });
    await turn("failed");
    expect(getAutoFix("s")).toEqual({ phase: "fixing", sent: 2, max: 2 });
    await turn("passed");
    expect(send).toHaveBeenCalledTimes(2);
    expect(getAutoFix("s")).toMatchObject({ phase: "stopped", cause: "passed", sent: 2 });
  });

  it("maximum atteint, puis compte remis à zéro par un message", async () => {
    for (let i = 0; i < 3; i++) await turn("failed");
    expect(send).toHaveBeenCalledTimes(2);
    expect(getAutoFix("s")).toMatchObject({ phase: "stopped", cause: "max", sent: 2 });
    await turn("failed");
    expect(getAutoFix("s")).toEqual({ phase: "fixing", sent: 1, max: 2 });
  });

  it("aucun fichier modifié : l'échec envoyé reste à régler", async () => {
    await turn("failed");
    await unchanged();
    expect(send).toHaveBeenCalledTimes(1);
    expect(getAutoFix("s")).toMatchObject({ phase: "stopped", cause: "unchanged", failed: { state: "failed" } });
  });

  it("sans correction, un tour sans modification ou réussi ne dit rien", async () => {
    await unchanged();
    expect(getAutoFix("s")).toBeNull();
    await turn("passed");
    expect(getAutoFix("s")).toBeNull();
  });

  it("une permission pendant la correction ne l'arrête pas", async () => {
    await turn("failed");
    works();
    activity("waiting", "permission");
    noteTerminalInput("s", "\r");
    activity("running", "tool");
    ends();
    await result(checks("failed", "failed"));
    expect(getAutoFix("s")).toEqual({ phase: "fixing", sent: 2, max: 2 });
  });

  it("le réveil après une tâche de fond ne remet pas le compte à zéro", async () => {
    await turn("failed");
    works();
    ends({ background: true });
    await result(checks("failed", "failed"));
    expect(getAutoFix("s")).toMatchObject({ cause: "notYours", sent: 1 });
    await turn("failed");
    await turn("failed");
    expect(send).toHaveBeenCalledTimes(2);
    expect(getAutoFix("s")).toMatchObject({ cause: "max" });
  });
});

describe("un seul envoi par résultat", () => {
  it("évènement reçu deux fois, même après la fin de l'envoi", async () => {
    works();
    ends();
    const c = checks("failed", "failed");
    emit("turn-checks-changed", { sessionId: "s", checks: c });
    await result(c);
    await result(c);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("envoi manuel au même moment : pas de second envoi", async () => {
    works();
    clock = Date.now() - 1000;
    ends();
    noteUserMessage("s");
    await result(checks("failed", "failed"));
    expect(send).not.toHaveBeenCalled();
  });
});

describe("arrêt par l'utilisateur", () => {
  it("message au milieu, tapé dans la zone de saisie ou le terminal", async () => {
    for (const message of [() => noteUserMessage("s"), () => noteTerminalInput("s", "\r")]) {
      await turn("failed");
      expect(isAutoFixing("s")).toBe(true);
      works();
      message();
      expect(getAutoFix("s")).toBeNull();
      ends();
    }
  });

  it("« Interrompre » pendant le tour, avant son début ou pendant la frappe", async () => {
    await turn("failed");
    works();
    interruptAutoFix("s");
    expect(mocks.sendInterrupt).toHaveBeenCalledTimes(1);
    ends({ event: "Interrupt" });
    await result(checks("failed", "failed"));
    expect(send).toHaveBeenCalledTimes(1);

    await turn("failed");
    interruptAutoFix("s");
    expect(mocks.sendInterrupt).toHaveBeenCalledTimes(2);
    works();
    ends({ event: "Interrupt" });

    let typed = () => {};
    send.mockImplementationOnce(() => new Promise((r) => (typed = r)));
    await turn("failed");
    interruptAutoFix("s");
    expect(mocks.sendInterrupt).toHaveBeenCalledTimes(2);
    typed();
    await flush();
    expect(mocks.sendInterrupt).toHaveBeenCalledTimes(3);
    expect(getAutoFix("s")).toBeNull();
  });

  it("« Interrompre » ou Échap pendant les vérifications", async () => {
    for (const stop of [interruptAutoFix, haltAutoFix]) {
      send.mockClear();
      works();
      ends();
      await result(checks("running", "running"));
      stop("s");
      await result(checks("failed", "failed"));
      expect(send).not.toHaveBeenCalled();
    }
    expect(mocks.api.turnChecksCancel).toHaveBeenCalledTimes(1);
    expect(mocks.sendInterrupt).not.toHaveBeenCalled();
  });

  it("option coupée pendant la boucle", async () => {
    await turn("failed");
    context!.settings = { enabled: false, max: 2 };
    await turn("failed");
    expect(send).toHaveBeenCalledTimes(1);
    expect(getAutoFix("s")).toMatchObject({ cause: "disabled", sent: 1 });
  });
});

describe("aucune vérification après une correction", () => {
  it("vérifications coupées, ou dernière commande retirée : la boucle s'arrête", async () => {
    await turn("failed");
    context!.settings = { enabled: false, max: 2 };
    await unchecked(true);
    expect(getAutoFix("s")).toMatchObject({ phase: "stopped", cause: "disabled", failed: { state: "failed" } });
    context!.settings = { enabled: true, max: 2 };
    await turn("failed");
    await unchecked(true);
    expect(getAutoFix("s")).toMatchObject({ phase: "stopped", cause: "notRunnable", failed: { state: "failed" } });
  });
});

describe("rien n'est envoyé", () => {
  it("zone de saisie non vide, ou autre conversation active dans le dossier", async () => {
    context!.draft = true;
    await turn("failed");
    expect(getAutoFix("s")).toMatchObject({ cause: "draft", sent: 0 });
    context = { ...context!, draft: false, sharedFolder: true };
    await turn("failed");
    expect(getAutoFix("s")).toMatchObject({ cause: "sharedFolder" });
    expect(send).not.toHaveBeenCalled();
  });

  it("message commencé dans le terminal", async () => {
    works();
    noteTerminalInput("s", "\x1b[A");
    noteTerminalInput("s", "e");
    ends();
    await result(checks("failed", "failed"));
    expect(getAutoFix("s")).toMatchObject({ cause: "draft" });
    expect(send).not.toHaveBeenCalled();
  });

  it("exécution planifiée, ou option coupée", async () => {
    context = null;
    await turn("failed");
    expect(getAutoFix("s")).toBeNull();
    context = { settings: { enabled: false, max: 2 }, editing: false, draft: false, sharedFolder: false };
    await turn("failed");
    expect(getAutoFix("s")).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("page rechargée pendant un tour, ou erreur d'API", async () => {
    emit("conversation-activity", { sessionId: "s", activity: null });
    await turn("failed");
    expect(send).not.toHaveBeenCalled();
    await turn("failed");
    expect(send).toHaveBeenCalledTimes(1);
    works();
    activity("waiting", "error");
    expect(getAutoFix("s")).toBeNull();
  });

  it("boîte à l'écran : l'envoi refusé ne compte pas", async () => {
    send.mockRejectedValueOnce(new Error("permission pending"));
    await turn("failed");
    expect(getAutoFix("s")).toMatchObject({ phase: "stopped", cause: "notYours", sent: 0 });
    expect(mocks.api.turnChecksDismiss).not.toHaveBeenCalled();
  });
});

describe("texte du bandeau", () => {
  it("avancement, puis issue", () => {
    const fixing = { phase: "fixing", sent: 1, max: 2 } as const;
    expect(bannerText(null, fixing)).toBe("Correction automatique 1 / 2");
    expect(bannerText(checks("running", "running"), fixing)).toBe("Correction automatique 1 / 2 · Vérification 1 / 1 : npm test");
    expect(bannerText(checks("passed", "passed"), { phase: "stopped", cause: "passed", sent: 2, failed: null })).toBe("Vérifications réussies après 2 corrections automatiques");
    expect(bannerText(checks("failed", "failed"), { phase: "stopped", cause: "unchanged", sent: 1, failed: null })).toContain("Claude n'a rien modifié");
    expect(bannerText(checks("failed", "failed"), null)).toBe("1 vérification en échec sur 1");
  });
});

it("consignes du message : ne pas affaiblir un test, ne rien modifier si l'erreur vient d'ailleurs", () => {
  const text = errorsToSend(checks("failed", "failed"))!;
  expect(text).toContain("n'affaiblis aucun test");
  expect(text).toContain("ne modifie aucun fichier et explique pourquoi");
});
