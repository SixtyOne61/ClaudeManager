// Une file du Chantier et une tâche planifiée arrêtées par la même limite d'utilisation
// (src/limitResume.ts) : chacune ne relance que sa propre conversation.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Activity } from "../activity";
import type { Config, Ticket } from "../api";

const api = vi.hoisted(() => ({
  chantierQueuesLoad: vi.fn(async () => ({})),
  chantierQueuesSave: vi.fn(async () => {}),
  scheduledTasksLoad: vi.fn(),
  scheduledTasksSave: vi.fn(async () => {}),
  scheduledGitState: vi.fn(async () => null),
  usageLimits: vi.fn(),
  keepAwake: vi.fn(async () => {}),
}));
const activity = vi.hoisted(() => ({
  current: new Map<string, Activity>(),
  listeners: new Set<(id: string, prev: Activity | null, next: Activity | null) => void>(),
}));
const sendMessage = vi.hoisted(() => vi.fn(async (_id: string, _text: string) => {}));
const writeToTerminal = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), api }));
vi.mock("../activity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../activity")>()),
  getActivity: (id: string) => activity.current.get(id) ?? null,
  onActivityChange: (f: (id: string, prev: Activity | null, next: Activity | null) => void) => {
    activity.listeners.add(f);
    return () => activity.listeners.delete(f);
  },
}));
vi.mock("../handoff", () => ({ isHandoffRunning: () => false }));
vi.mock("../conversation", () => ({ sendMessage }));
vi.mock("../notify", () => ({ notifySystem: () => {} }));
vi.mock("../pty", () => ({ isTerminalRunning: () => true, writeToTerminal }));
vi.mock("../modules/review/loop", () => ({ isReviewRunning: () => false, reviewLimit: () => null, startQueueReview: vi.fn(), subscribeReviewRun: () => () => {} }));

import { registerScreen } from "../limitResume";
import { addLot, newQueue, reduce, RESUME_MESSAGE } from "../modules/chantier/queue";
import { startQueueRunner } from "../modules/chantier/queueRunner";
import { getQueue, updateQueue } from "../modules/chantier/queueStore";
import { RESUME_RUN_MESSAGE } from "../modules/scheduledTasks/prompt";
import { runNow, startRunner, stopTask } from "../modules/scheduledTasks/runner";
import { getScheduledTasks } from "../modules/scheduledTasks/store";
import type { ScheduledTask } from "../modules/scheduledTasks/task";

const TICKET = ".scratch/lot/issues/01-t.md";
const ticket: Ticket = { number: 1, title: "T", path: TICKET, status: "claimed", unknownStatus: false, group: "todo", blockedBy: [], blocked: false };
const task: ScheduledTask = {
  id: "t1",
  name: "Semaine",
  prompt: "Résume",
  projects: ["p"],
  action: "report",
  reportScope: "perProject",
  frequency: { kind: "daily", hour: 9, minute: 0 },
  permissionMode: "auto",
  enabled: false,
  handledUntil: 0,
};
const MIN = 60_000;
const NO_BOX: string[] = [];
const UNKNOWN_BOX = ["Do you want to proceed?", "❯ 1. Yes", "  2. No", "Enter to confirm · Esc to cancel"];
const screens: Record<string, string[]> = {};
let stops: (() => void)[] = [];

const runStatus = () => getScheduledTasks()!.runs.slice(-1)[0].status.kind;
const queueStatus = () => getQueue("p")!.status.kind;

/** La file (`ticket`) et la tâche (`run`) tournent, puis la même limite les arrête toutes les deux. */
beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  activity.current.clear();
  screens.ticket = NO_BOX;
  screens.run = NO_BOX;
  api.scheduledTasksLoad.mockResolvedValue({ tasks: [task], runs: [] });
  const config = { projects: {} } as unknown as Config;
  stops = [
    startQueueRunner({ config: () => config, projectPath: () => "C:/p", projectName: () => "P", launch: vi.fn(), applyConfig: () => {} }),
    startRunner({
      enabled: () => true,
      config: () => config,
      projectName: () => "P",
      projectPath: () => "C:/p",
      noProject: () => null,
      openConversations: () => [],
      close: () => {},
      launch: async (_k, _p, _t, _o, started) => {
        started("run");
        return null;
      },
    }),
    ...["ticket", "run"].map((id) => registerScreen(id, () => screens[id])),
  ];
  await vi.advanceTimersByTimeAsync(10);
  const lot = { dir: "lot", kind: "feature" as const, title: "Lot", spec: null, tickets: [ticket] };
  const started = reduce(addLot(newQueue({ review: null }), lot), { type: "start" });
  updateQueue("p", () => reduce(started, { type: "launched", ticket: TICKET, sessionId: "ticket" }));
  await runNow(task);
  await vi.advanceTimersByTimeAsync(10);

  const reset = Date.now() + 30 * MIN;
  api.usageLimits.mockResolvedValue({ fiveHour: { usedPercentage: 100, resetsAt: reset / 1000 }, sevenDay: null, at: Date.now() });
  for (const id of ["ticket", "run"]) {
    const next: Activity = { sessionId: id, state: "waiting", kind: "error", event: "StopFailure", detail: "rate_limit", at: 0 };
    activity.current.set(id, next);
    activity.listeners.forEach((f) => f(id, null, next));
  }
  await vi.advanceTimersByTimeAsync(0);
});

afterEach(() => {
  stopTask("t1");
  updateQueue("p", () => undefined);
  stops.forEach((f) => f());
  vi.useRealTimers();
});

it("chacune relance sa conversation, une fois, avec son message", async () => {
  expect([queueStatus(), runStatus()]).toEqual(["waitingLimit", "waitingLimit"]);
  await vi.advanceTimersByTimeAsync(32 * MIN);
  expect(sendMessage.mock.calls).toHaveLength(2);
  expect(sendMessage.mock.calls).toEqual(expect.arrayContaining([["ticket", RESUME_MESSAGE], ["run", RESUME_RUN_MESSAGE]]));
  expect([queueStatus(), runStatus()]).toEqual(["running", "running"]);
});

it("menu non reconnu chez l'une : l'autre repart quand même", async () => {
  screens.run = UNKNOWN_BOX;
  await vi.advanceTimersByTimeAsync(32 * MIN);
  expect(sendMessage.mock.calls).toEqual([["ticket", RESUME_MESSAGE]]);
  expect(writeToTerminal).not.toHaveBeenCalled();
  expect([queueStatus(), runStatus()]).toEqual(["running", "waitingUser"]);
});
