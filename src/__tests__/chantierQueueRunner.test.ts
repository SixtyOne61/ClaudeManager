// Exécution de la file du Chantier avec la review avant le commit : src/modules/chantier/queueRunner.ts.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Activity } from "../activity";
import type { Config, Lot, Ticket } from "../api";
import type { LoopLimit, QueueReviewOutcome, QueueReviewStarted } from "../modules/review/loop";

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
const review = vi.hoisted(() => ({ startQueueReview: vi.fn(), running: new Set<string>(), limits: new Map<string, LoopLimit>() }));
const sendMessage = vi.hoisted(() => vi.fn());
const writeToTerminal = vi.hoisted(() => vi.fn());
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
vi.mock("../conversation", () => ({ sendMessage }));
vi.mock("../notify", () => ({ notifySystem }));
vi.mock("../pty", () => ({ isTerminalRunning: (id: string) => terminals.has(id), writeToTerminal }));
vi.mock("../modules/review/loop", () => ({
  startQueueReview: review.startQueueReview,
  isReviewRunning: (id: string) => review.running.has(id),
  subscribeReviewRun: () => () => {},
  reviewLimit: (id: string) => review.limits.get(id) ?? null,
}));

import { getQueue, loadQueues, updateQueue } from "../modules/chantier/queueStore";
import { reduce, addLot, newQueue, RESUME_MESSAGE, type TicketQueue } from "../modules/chantier/queue";
import { registerScreen } from "../pendingBox";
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

const config = { projects: {}, modules: { review: { enabled: true }, chantier: { enabled: true } } } as unknown as Config;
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
function runningQueue(agent: string | null = null, resumeAfterLimit = true) {
  let q: TicketQueue = reduce(addLot(newQueue({ review: { agent }, resumeAfterLimit }), lot("ready-for-agent")), { type: "start" });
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
  review.limits.clear();
  sendMessage.mockResolvedValue(undefined);
  writeToTerminal.mockResolvedValue(undefined);
  api.usageLimits.mockResolvedValue(null);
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

  it("détection en échec (délai dépassé) : le ticket n'est pas marqué fait sans commit, et l'échec n'est pas retenu", async () => {
    let q: TicketQueue = reduce(addLot(newQueue(null), lot("ready-for-agent")), { type: "start" });
    q = reduce(q, { type: "launched", ticket: P(1), sessionId: "s1" });
    updateQueue(key, () => q);
    api.vcsDetect.mockRejectedValue("p4 info: no response after 30 s");
    await ticketTurnEnds();
    expect(getQueue(key)!.items[0].state).not.toBe("done");
    expect(getQueue(key)!.status).toMatchObject({ reason: { code: "commitFailed", error: "p4 info: no response after 30 s" } });
    expect(launch).not.toHaveBeenCalled();

    api.vcsDetect.mockResolvedValue({ kind: "git" });
    startQueue(key);
    await vi.advanceTimersByTimeAsync(10);
    expect(api.vcsCommit).toHaveBeenCalledTimes(1);
    expect(getQueue(key)!.items[0]).toMatchObject({ state: "done", commit: "abc1234" });
  });
});

describe("fin de tour sans done", () => {
  async function turnEndsWith(ticket: Ticket) {
    let q: TicketQueue = reduce(addLot(newQueue(null), lot("ready-for-agent")), { type: "start" });
    q = reduce(q, { type: "launched", ticket: P(1), sessionId: "s1" });
    updateQueue(key, () => q);
    api.chantierRead.mockResolvedValue([{ ...lot("ready-for-agent"), tickets: [ticket, tk(2, "ready-for-agent")] }]);
    activity.current.set("s1", turn("s1"));
    activity.listener?.("s1", null, turn("s1"));
    await vi.advanceTimersByTimeAsync(10_000);
  }

  it("statut connu mais pas done : pause « pas passé à done »", async () => {
    await turnEndsWith(tk(1, "claimed"));
    expect(getQueue(key)?.status).toEqual({ kind: "paused", reason: { code: "notDone", ticket: 1 } });
  });

  it("statut illisible : pause qui cite la valeur brute, rien n'est commité", async () => {
    const status = "done · Depends on: nothing";
    await turnEndsWith({ ...tk(1, status), unknownStatus: true, group: "todo" });
    expect(getQueue(key)?.status).toEqual({ kind: "paused", reason: { code: "unreadableStatus", ticket: 1, status } });
    expect(api.vcsCommit).not.toHaveBeenCalled();
  });
});

const limited = (id: string): Activity => ({ sessionId: id, state: "waiting", kind: "error", event: "StopFailure", detail: "rate_limit", at: 0 });
const working = (id: string): Activity => ({ sessionId: id, state: "running", kind: "prompt", event: "UserPromptSubmit", at: 0 });

/** Change l'état de la conversation `id`, comme le fait le suivi de l'activité. */
function setActivity(id: string, next: Activity) {
  const prev = activity.current.get(id) ?? null;
  activity.current.set(id, next);
  activity.listener?.(id, prev, next);
}

/** Le prochain relevé de la limite reste en attente jusqu'à l'appel de la fonction renvoyée. */
function pendingLimits() {
  let release!: (v: null) => void;
  api.usageLimits.mockImplementationOnce(() => new Promise((r) => (release = r)));
  return async () => {
    release(null);
    await vi.advanceTimersByTimeAsync(0);
  };
}

describe("limite d'utilisation pendant un ticket", () => {
  it("limite réelle : attente", async () => {
    runningQueue();
    const release = pendingLimits();
    setActivity("s1", limited("s1"));
    await release();
    expect(getQueue(key)!.status).toMatchObject({ kind: "waitingLimit", known: false });
  });

  it("conversation repartie pendant le relevé : la file reste en marche", async () => {
    runningQueue();
    const release = pendingLimits();
    setActivity("s1", limited("s1"));
    setActivity("s1", working("s1"));
    await release();
    expect(getQueue(key)!.status).toEqual({ kind: "running" });
    expect(notifySystem).not.toHaveBeenCalled();
  });

  it("file passée au ticket suivant pendant le relevé : inchangée", async () => {
    runningQueue();
    const release = pendingLimits();
    setActivity("s1", limited("s1"));
    updateQueue(key, (q) => reduce(reduce(q!, { type: "ticketDone", ticket: P(1) }), { type: "launched", ticket: P(2), sessionId: "s2" }));
    const before = getQueue(key);
    await release();
    expect(getQueue(key)).toBe(before);
  });
});

describe("limite d'utilisation pendant la review", () => {

  // Écrans des deux conversations affichés, sans boîte ouverte.
  let offScreens: (() => void)[] = [];
  beforeEach(() => {
    offScreens = ["s1", "r1"].map((id) => registerScreen(id, () => []));
  });
  afterEach(() => offScreens.forEach((off) => off()));

  /** Review lancée pour le ticket 1 (auteur s1, reviewer r1), boucle en cours. */
  async function reviewing(resumeAfterLimit = true) {
    runningQueue(null, resumeAfterLimit);
    pendingReview();
    await ticketTurnEnds();
    review.running.add("s1");
    sendMessage.mockClear();
  }

  /** La conversation `id` (rôle `role`) s'arrête sur la limite ; la boucle l'attend. */
  async function hitLimit(id: string, role: LoopLimit["role"], prompt = "demande de relecture") {
    review.limits.set("s1", { role, sessionId: id, prompt });
    activity.current.set(id, limited(id));
    activity.listener?.(id, null, limited(id));
    await vi.advanceTimersByTimeAsync(0);
  }

  it("reviewer, option active : attente jusqu'à la remise à zéro + 1 min, puis la demande de relecture lui est renvoyée", async () => {
    await reviewing();
    const reset = Date.now() + 30 * 60_000;
    api.usageLimits.mockResolvedValue({ fiveHour: { usedPercentage: 100, resetsAt: reset / 1000 }, sevenDay: null, at: Date.now() });
    await hitLimit("r1", "reviewer", "relis le diff du ticket");

    expect(getQueue(key)!.status).toEqual({ kind: "waitingLimit", until: reset + 60_000, known: true });
    expect(api.keepAwake).toHaveBeenLastCalledWith("queue", true);
    expect(notifySystem).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(31 * 60_000 - 1_000);
    expect(sendMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith("r1", "relis le diff du ticket");
    expect(getQueue(key)!.status).toEqual({ kind: "running" });
    expect(getQueue(key)!.items[0].state).toBe("reviewing");
  });

  it("auteur, option active, remise à zéro inconnue : nouvel essai dans 15 min avec le message de reprise ; encore limité → nouvelle attente", async () => {
    await reviewing();
    await hitLimit("s1", "author");
    const status = getQueue(key)!.status;
    expect(status).toMatchObject({ kind: "waitingLimit", known: false });

    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith("s1", RESUME_MESSAGE);
    expect(getQueue(key)!.status).toEqual({ kind: "running" });

    // La reprise retombe sur la limite : nouvelle attente.
    activity.listener?.("s1", limited("s1"), working("s1"));
    await hitLimit("s1", "author");
    expect(getQueue(key)!.status).toMatchObject({ kind: "waitingLimit", known: false });
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it("option inactive : pause « limite atteinte », levée quand l'utilisateur relance la conversation", async () => {
    await reviewing(false);
    await hitLimit("r1", "reviewer");
    expect(getQueue(key)!.status).toEqual({ kind: "paused", reason: { code: "limit" } });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(sendMessage).not.toHaveBeenCalled();

    activity.listener?.("r1", limited("r1"), working("r1"));
    expect(getQueue(key)!.status).toEqual({ kind: "running" });
  });

  it("menu de la limite fermé avant de relancer le reviewer", async () => {
    await reviewing();
    let lines = ["You've hit your limit · resets 3pm", "❯ 1. Stop and wait for limit to reset", "  2. Upgrade your plan", "Enter to confirm · Esc to cancel"];
    const off = registerScreen("r1", () => lines);
    writeToTerminal.mockImplementation(async () => {
      lines = [];
    });
    await hitLimit("r1", "reviewer");
    await vi.advanceTimersByTimeAsync(15 * 60_000 + 2_000);
    off();
    expect(writeToTerminal).toHaveBeenCalledTimes(1);
    expect(writeToTerminal.mock.calls[0][0]).toBe("r1");
    expect(sendMessage).toHaveBeenCalledWith("r1", "demande de relecture");
  });

  it("menu non reconnu au moment de reprendre : pause, rien n'est tapé", async () => {
    await reviewing();
    const off = registerScreen("s1", () => ["Do you want to proceed?", "❯ 1. Yes", "  2. No", "Enter to confirm · Esc to cancel"]);
    await hitLimit("s1", "author");
    await vi.advanceTimersByTimeAsync(15 * 60_000 + 2_000);
    off();
    expect(getQueue(key)!.status).toEqual({ kind: "paused", reason: { code: "limitMenu", ticket: 1 } });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(writeToTerminal).not.toHaveBeenCalled();
  });

  it("écran de la conversation illisible (aucun terminal affiché) : pause, rien n'est tapé", async () => {
    await reviewing();
    offScreens.forEach((off) => off());
    await hitLimit("r1", "reviewer");
    await vi.advanceTimersByTimeAsync(15 * 60_000 + 2_000);
    expect(getQueue(key)!.status).toEqual({ kind: "paused", reason: { code: "limitMenu", ticket: 1 } });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(writeToTerminal).not.toHaveBeenCalled();
  });

  it("conversation repartie pendant le relevé de la limite : rien n'est tapé, la file reste en marche", async () => {
    await reviewing();
    await hitLimit("s1", "author");
    let release!: () => void;
    // Le relevé annonce une remise à zéro plus tardive : sans contrôle, nouvelle attente puis message tapé.
    api.usageLimits.mockImplementationOnce(
      () => new Promise((r) => (release = () => r({ fiveHour: { usedPercentage: 100, resetsAt: (Date.now() + 30 * 60_000) / 1000 }, sevenDay: null, at: Date.now() }))),
    );
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    activity.listener?.("s1", limited("s1"), working("s1"));
    expect(getQueue(key)!.status).toEqual({ kind: "running" });
    release();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(getQueue(key)!.status).toEqual({ kind: "running" });
  });

  it("reviewer reparti pendant le relevé, auteur arrêté sur la limite : la file reste en marche", async () => {
    await reviewing();
    activity.current.set("s1", limited("s1"));
    const release = pendingLimits();
    setActivity("r1", limited("r1"));
    setActivity("r1", working("r1"));
    await release();
    expect(getQueue(key)!.status).toEqual({ kind: "running" });
  });

  it("seule la conversation arrêtée est relancée", async () => {
    await reviewing();
    await hitLimit("r1", "reviewer");
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(sendMessage.mock.calls.map((c) => c[0])).toEqual(["r1"]);
  });
});
