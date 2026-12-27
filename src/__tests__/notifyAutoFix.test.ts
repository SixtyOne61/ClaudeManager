// Notification de fin de tour (src/notify.ts) avec la correction automatique (src/autoFixLoop.ts) :
// une seule, quand la main revient à l'utilisateur.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Activity } from "../activity";
import type { Config, TurnChecks } from "../api";
import { interruptAutoFix, noteUserMessage, registerAutoFix, type AutoFixPort } from "../autoFixLoop";
import { t } from "../i18n";
import { startNotifications } from "../notify";

const mocks = vi.hoisted(() => ({
  events: new Map<string, ((e: { payload: unknown }) => void)[]>(),
  api: { notifySystem: vi.fn(), reviewList: async () => [], turnChecksDismiss: async () => {}, turnChecksCancel: async () => {} },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, f: (e: { payload: unknown }) => void) => {
    mocks.events.set(name, [...(mocks.events.get(name) ?? []), f]);
    return () => {};
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => [] }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ isFocused: async () => true, onFocusChanged: async () => () => {} }) }));
vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), api: mocks.api }));
vi.mock("../conversation", async (importOriginal) => ({ ...(await importOriginal<typeof import("../conversation")>()), sendInterrupt: async () => {} }));

const emit = (name: string, payload: unknown) => mocks.events.get(name)?.forEach((f) => f({ payload }));
const flush = () => new Promise((r) => setTimeout(r, 0));
let clock = 0;
const activity = (state: Activity["state"], kind: Activity["kind"], event = "Test") =>
  emit("conversation-activity", { sessionId: "s", activity: { sessionId: "s", state, kind, event, at: ++clock } });
const works = () => activity("running", "prompt");
const ends = () => activity("waiting", "turn", "Stop");
async function result(state: "running" | "passed" | "failed") {
  const checks: TurnChecks = { sessionId: "s", at: clock, state, results: [{ command: "npm test", dir: "", state, code: 1, output: "" }] };
  emit("turn-checks-changed", { sessionId: "s", checks });
  await flush();
}
async function turn(state: "passed" | "failed") {
  works();
  ends();
  await result("running");
  await result(state);
}
async function unchecked(changed: boolean) {
  emit("turn-unchecked", { sessionId: "s", at: clock, changed });
  await flush();
}
/** Textes des notifications envoyées depuis le début du test. */
const sent = () => mocks.api.notifySystem.mock.calls.map((c) => c[1]);
const PLAIN = t("app.notification.turnEnd");
const FIXED = t("app.notification.fixed");
const NOT_FIXED = t("app.notification.notFixed");
const PERMISSION = t("app.notification.permission");

const config = { notificationsEnabled: true, notifyTurnEnd: true, notifyActionRequired: true } as Config;
let context: NonNullable<ReturnType<AutoFixPort["context"]>>;
let activeTab: string | null;
let stops: (() => void)[] = [];

beforeEach(async () => {
  mocks.api.notifySystem.mockReset().mockResolvedValue(true);
  clock = Date.now() + 1000;
  activeTab = null;
  context = { settings: { enabled: true, max: 2 }, editing: false, draft: false, sharedFolder: false };
  stops = [
    startNotifications(() => ({ config, activeTab, titleOf: () => null, openTab: () => {} })),
    registerAutoFix("s", { context: () => context, send: async () => {} }),
  ];
  await flush();
  activity("waiting", "start");
});
afterEach(() => {
  stops.forEach((f) => f());
  emit("conversation-activity", { sessionId: "s", activity: null });
});

it("tour sans vérification : dès que l'app le sait", async () => {
  works();
  ends();
  expect(sent()).toEqual([]);
  await unchecked(false);
  expect(sent()).toEqual([PLAIN]);
});

it("réussite immédiate : après les vérifications", async () => {
  works();
  ends();
  await result("running");
  expect(sent()).toEqual([]);
  await result("passed");
  expect(sent()).toEqual([PLAIN]);
});

it("correction réussie : une seule notification", async () => {
  await turn("failed");
  expect(sent()).toEqual([]);
  await turn("passed");
  expect(sent()).toEqual([FIXED]);
});

it("maximum atteint, ou rien modifié : toujours en échec", async () => {
  for (let i = 0; i < 3; i++) await turn("failed");
  expect(sent()).toEqual([NOT_FIXED]);
  await turn("failed");
  works();
  ends();
  await unchecked(false);
  expect(sent()).toEqual([NOT_FIXED, NOT_FIXED]);
});

it("échec pas relancé : l'issue n'est pas affirmée", async () => {
  await turn("failed");
  works();
  ends();
  await unchecked(true);
  expect(sent()).toEqual([PLAIN]);
});

it("échec sans envoi possible : notification ordinaire", async () => {
  context.draft = true;
  await turn("failed");
  expect(sent()).toEqual([PLAIN]);
});

it("permission pendant une correction : signalée tout de suite", async () => {
  await turn("failed");
  works();
  activity("waiting", "permission");
  expect(sent()).toEqual([PERMISSION]);
  activity("running", "tool");
  ends();
  await result("passed");
  expect(sent()).toEqual([PERMISSION, FIXED]);
});

it("option coupée : à la fin du tour, sans attendre", async () => {
  context.settings.enabled = false;
  works();
  ends();
  expect(sent()).toEqual([PLAIN]);
  await result("failed");
  expect(sent()).toEqual([PLAIN]);
});

it("tour interrompu : sans attendre des vérifications qui ne viendront pas", () => {
  works();
  activity("waiting", "turn", "Interrupt");
  expect(sent()).toEqual([PLAIN]);
});

it("nouveau message pendant les vérifications : seule la fin du nouveau tour compte", async () => {
  works();
  ends();
  await result("running");
  await turn("passed");
  expect(sent()).toEqual([PLAIN]);
});

it("message sans nouveau tour pendant les vérifications : la fin de tour reste signalée", async () => {
  clock = Date.now() - 1000;
  works();
  ends();
  await result("running");
  noteUserMessage("s");
  await result("running");
  expect(sent()).toEqual([]);
  await result("failed");
  expect(sent()).toEqual([PLAIN]);
});

it("onglet regardé : compte quand la main revient, pas à la fin du tour", async () => {
  activeTab = "s";
  works();
  ends();
  activeTab = null;
  await result("passed");
  expect(sent()).toEqual([PLAIN]);
  activeTab = "s";
  works();
  ends();
  interruptAutoFix("s");
  await turn("passed");
  expect(sent()).toEqual([PLAIN]);
});
