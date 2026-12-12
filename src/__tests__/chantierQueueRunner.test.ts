// Exécution de la file du Chantier avec la review avant le commit : src/modules/chantier/queueRunner.ts.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Activity } from "../activity";
import type { Config, Lot, Ticket } from "../api";
import type { QueueReviewOutcome, QueueReviewStarted } from "../modules/review/loop";

const api = vi.hoisted(() => ({
  chantierQueuesLoad: vi.fn(),
  chantierQueuesSave: vi.fn(),
  chantierRead: vi.fn(),
  vcsDetect: vi.fn(),
  vcsCommit: vi.fn(),
  usageLimits: vi.fn(),
  keepAwake: vi.fn(),
  listReviewerAgents: vi.fn(),
}));
const activity = vi.hoisted(() => ({
  current: new Map<string, Activity>(),
  listener: null as null | ((id: string, prev: Activity | null, next: Activity | null) => void),
}));
const review = vi.hoisted(() => ({ startQueueReview: vi.fn(), running: new Set<string>() }));
const notifySystem = vi.hoisted(() => vi.fn());
const terminals = vi.hoisted(() => new Set<string>());

vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), api }));
vi.mock("../activity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../activity")>()),
  getActivity: (id: string) => activity.current.get(id) ?? null,
  onActivityChange: (f: typeof activity.listener) => {
    activity.listener = f;
    return () => {
      activity.listener = null;
    };
  },
}));
vi.mock("../handoff", () => ({ isHandoffRunning: () => false }));
vi.mock("../conversation", () => ({ sendMessage: vi.fn() }));
vi.mock("../notify", () => ({ notifySystem }));
vi.mock("../pty", () => ({ isTerminalRunning: (id: string) => terminals.has(id), writeToTerminal: vi.fn() }));
vi.mock("../modules/review/loop", () => ({
  startQueueReview: review.startQueueReview,
  isReviewRunning: (id: string) => review.running.has(id),
  subscribeReviewRun: () => () => {},
}));

import { getQueue, loadQueues, updateQueue } from "../modules/chantier/queueStore";
import { reduce, addLot, newQueue, type TicketQueue } from "../modules/chantier/queue";
import { startQueue, startQueueRunner } from "../modules/chantier/queueRunner";

const P = (n: number) => `.scratch/lot/issues/0${n}-t.md`;
const tk = (n: number, status: string): Ticket => ({
  number: n,
  title: `Ticket ${n}`,
  path: P(n),
  status,
  unknownStatus: false,
  group: status === "done" ? "done" : "todo",
  blockedBy: [],
  blocked: false,
});
const lot = (s1: string, s2 = "ready-for-agent"): Lot => ({ dir: "lot", kind: "feature", title: "Lot", spec: ".scratch/lot/spec.md", tickets: [tk(1, s1), tk(2, s2)] });

const config = { modules: { review: { enabled: true }, chantier: { enabled: true } } } as unknown as Config;
const turn = (id: string): Activity => ({ sessionId: id, state: "waiting", kind: "turn", event: "Stop", at: 0 });

let seq = 0;
let key = "";
let stop: () => void = () => {};
const launch = vi.fn();
const applyConfig = vi.fn();

/** Démarre la review : son issue est résolue par le test. */
function pendingReview(reviewerId = "r1") {
  let resolve!: (o: QueueReviewOutcome) => void;
  const outcome = new Promise<QueueReviewOutcome>((r) => (resolve = r));
  const started: QueueReviewStarted = { config: { projects: {} } as unknown as Config, reviewerId, maxIterations: 3, outcome };
  review.startQueueReview.mockResolvedValueOnce(started);
  return resolve;
}

/** File de deux tickets, en marche, ticket 1 lancé dans `s1`, avec la review choisie. */
function runningQueue(agent: string | null = null) {
  let q: TicketQueue = reduce(addLot(newQueue({ review: { agent } }), lot("ready-for-agent")), { type: "start" });
  q = reduce(q, { type: "launched", ticket: P(1), sessionId: "s1" });
  updateQueue(key, () => q);
}

/** La conversation du ticket finit son tour, le ticket est passé à `done` : il est relu. */
async function ticketTurnEnds() {
  api.chantierRead.mockResolvedValue([lot("done")]);
  activity.current.set("s1", turn("s1"));
  activity.listener?.("s1", null, turn("s1"));
  await vi.advanceTimersByTimeAsync(3_000);
}

beforeAll(async () => {
  api.chantierQueuesLoad.mockResolvedValue({});
  await loadQueues();
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  key = `p${++seq}`;
  activity.current.clear();
  review.running.clear();
  terminals.clear();
  terminals.add("s1");
  terminals.add("r1");
  api.chantierQueuesSave.mockResolvedValue(undefined);
  api.vcsDetect.mockResolvedValue({ kind: "git" });
  api.vcsCommit.mockResolvedValue("abc1234");
  api.keepAwake.mockResolvedValue(undefined);
  api.listReviewerAgents.mockResolvedValue([{ name: "security", description: "", model: null, location: "project", path: "security.md", masked: false, error: null }]);
  launch.mockImplementation(async (_key: string, _path: string, _prompt: unknown, started: (id: string) => void) => {
    started("s2");
    return null;
  });
  stop = startQueueRunner({ config: () => config, projectPath: () => "C:/p", projectName: () => "Projet", launch, applyConfig });
});

afterEach(() => {
  updateQueue(key, () => undefined);
  stop();
  vi.useRealTimers();
});

describe("review avant le commit", () => {
  it("approuvée → commit avec la ligne Review, puis ticket suivant", async () => {
    runningQueue("security");
    const resolve = pendingReview();
    await ticketTurnEnds();

    expect(review.startQueueReview).toHaveBeenCalledWith({ authorId: "s1", cwd: "C:/p", projectKey: key, agent: "security" });
    expect(applyConfig).toHaveBeenCalled();
    expect(api.vcsCommit).not.toHaveBeenCalled();
    expect(getQueue(key)!.items[0]).toMatchObject({ state: "reviewing", review: { reviewerId: "r1", iteration: 1, max: 3 } });

    api.chantierRead.mockResolvedValue([lot("done")]);
    resolve({ kind: "approved", iterations: 2 });
    await vi.advanceTimersByTimeAsync(10);

    expect(api.vcsCommit).toHaveBeenCalledWith("C:/p", "01 Ticket 1\n\nChantier : .scratch/lot/issues/01-t.md\nReview : approuvée (security, 2 itérations)");
    expect(getQueue(key)!.items[0]).toMatchObject({ state: "done", commit: "abc1234" });
    expect(launch).toHaveBeenCalledTimes(1);
    expect(launch.mock.calls[0][2].text).toContain(".scratch/lot/issues/02-t.md");
  });

  it("p4 approuvée : rien n'est soumis, ticket suivant", async () => {
    api.vcsDetect.mockResolvedValue({ kind: "p4" });
    runningQueue();
    const resolve = pendingReview();
    await ticketTurnEnds();
    resolve({ kind: "approved", iterations: 1 });
    await vi.advanceTimersByTimeAsync(10);
    expect(api.vcsCommit).not.toHaveBeenCalled();
    expect(getQueue(key)!.items[0].state).toBe("done");
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("non approuvée → pause sans commit, notification ; Reprendre → commit tel quel puis suivant", async () => {
    runningQueue();
    const resolve = pendingReview();
    await ticketTurnEnds();
    resolve({ kind: "notApproved", reason: "maxIterations", iterations: 3 });
    await vi.advanceTimersByTimeAsync(10);

    expect(getQueue(key)!.status).toEqual({ kind: "paused", reason: { code: "reviewNotApproved", ticket: 1 } });
    expect(api.vcsCommit).not.toHaveBeenCalled();
    expect(notifySystem).toHaveBeenCalledTimes(1);
    expect(launch).not.toHaveBeenCalled();

    startQueue(key);
    await vi.advanceTimersByTimeAsync(10);
    expect(api.vcsCommit).toHaveBeenCalledWith("C:/p", "01 Ticket 1\n\nChantier : .scratch/lot/issues/01-t.md\nReview : non approuvée, reprise à la main");
    expect(getQueue(key)!.items[0]).toMatchObject({ state: "done", commit: "abc1234" });
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("reviewer spécialisé introuvable → la file s'arrête, rien n'est relu ni commité", async () => {
    runningQueue("supprime");
    await ticketTurnEnds();
    expect(review.startQueueReview).not.toHaveBeenCalled();
    expect(api.vcsCommit).not.toHaveBeenCalled();
    expect(getQueue(key)!.status).toEqual({ kind: "stopped", reason: { code: "reviewerMissing", agent: "supprime" } });
    expect(notifySystem).toHaveBeenCalledTimes(1);
  });

  it("permission chez le reviewer → pause, levée quand il retravaille", async () => {
    runningQueue();
    pendingReview();
    await ticketTurnEnds();
    review.running.add("s1");
    const ask: Activity = { sessionId: "r1", state: "waiting", kind: "permission", event: "Notification", at: 0 };
    activity.listener?.("r1", null, ask);
    expect(getQueue(key)!.status).toEqual({ kind: "paused", reason: { code: "reviewWaitingUser", ticket: 1 } });
    activity.listener?.("r1", ask, { ...ask, state: "running", kind: "tool" });
    expect(getQueue(key)!.status).toEqual({ kind: "running" });
  });

  it("conversation du reviewer fermée pendant la review → la file s'arrête", async () => {
    runningQueue();
    pendingReview();
    await ticketTurnEnds();
    review.running.add("s1");
    terminals.delete("r1");
    activity.listener?.("r1", turn("r1"), null);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(getQueue(key)!.status).toEqual({ kind: "stopped", reason: { code: "reviewClosed", ticket: 1 } });
    expect(api.vcsCommit).not.toHaveBeenCalled();
  });

  it("rien à relire → pas de review, le ticket est fini", async () => {
    runningQueue();
    review.startQueueReview.mockRejectedValueOnce('{"uiError":"review.nothingToReview","params":{}}');
    await ticketTurnEnds();
    expect(getQueue(key)!.items[0].state).toBe("done");
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("sans review : commit direct", async () => {
    let q: TicketQueue = reduce(addLot(newQueue(null), lot("ready-for-agent")), { type: "start" });
    q = reduce(q, { type: "launched", ticket: P(1), sessionId: "s1" });
    updateQueue(key, () => q);
    await ticketTurnEnds();
    expect(review.startQueueReview).not.toHaveBeenCalled();
    expect(api.vcsCommit).toHaveBeenCalledWith("C:/p", "01 Ticket 1\n\nChantier : .scratch/lot/issues/01-t.md");
  });
});
