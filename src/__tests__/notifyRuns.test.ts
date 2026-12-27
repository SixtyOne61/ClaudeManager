// Notifications d'état (src/notify.ts) pour la conversation d'une tâche planifiée : une permission
// ou une question est signalée ici ; la fin, l'échec et la limite le sont par le suivi des exécutions (scheduledTasksRunner.test.ts).
import { beforeEach, expect, it, vi } from "vitest";
import type { Activity } from "../activity";
import type { Config } from "../api";
import { startNotifications } from "../notify";

const api = vi.hoisted(() => ({ notifySystem: vi.fn(), reviewList: async () => [] }));
const activity = vi.hoisted(() => ({ listener: null as null | ((id: string, prev: Activity | null, next: Activity | null) => void) }));
vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), api }));
vi.mock("../activity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../activity")>()),
  onActivityChange: (f: typeof activity.listener) => {
    activity.listener = f;
    return () => {};
  },
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ isFocused: async () => false, onFocusChanged: async () => () => {} }) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("../modules/scheduledTasks/store", () => ({ isRunConversation: (id: string) => id === "run" }));

const act = (over: Partial<Activity>): Activity => ({ sessionId: "", state: "waiting", kind: "turn", event: "Test", at: 0, ...over });
const config = { notificationsEnabled: true, notifyTurnEnd: true, notifyActionRequired: true } as Config;

beforeEach(() => {
  api.notifySystem.mockReset().mockResolvedValue(true);
  startNotifications(() => ({ config, activeTab: null, titleOf: () => null, openTab: () => {} }));
});

it.each([
  ["fin de tour", { kind: "turn" }, 0],
  ["erreur", { kind: "error", detail: "server_error" }, 0],
  ["limite d'utilisation", { kind: "error", detail: "rate_limit" }, 0],
  ["permission", { kind: "permission" }, 1],
] as [string, Partial<Activity>, number][])("%s", (_name, next, forRun) => {
  const running = act({ state: "running", kind: "tool" });
  activity.listener!("run", running, act(next));
  expect(api.notifySystem).toHaveBeenCalledTimes(forRun);
  activity.listener!("autre", running, act(next));
  expect(api.notifySystem).toHaveBeenCalledTimes(forRun + 1);
});
