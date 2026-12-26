// Boucle de review en mode file (file du Chantier) : src/modules/review/loop.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Review, ReviewerTurn } from "../api";

const api = vi.hoisted(() => ({
  reviewStart: vi.fn(),
  reviewFirstMessage: vi.fn(),
  reviewReviewerTurn: vi.fn(),
  reviewReformatMessage: vi.fn(),
  reviewAuthorMessage: vi.fn(),
  reviewAuthorTurn: vi.fn(),
  reviewReviewerFollowup: vi.fn(),
  reviewStopLoop: vi.fn(),
  reviewCancelCheck: vi.fn(),
  reviewList: vi.fn(),
  reviewGet: vi.fn(),
}));
const pty = vi.hoisted(() => ({
  killTerminal: vi.fn(),
  startReviewerTerminal: vi.fn(),
  isTerminalRunning: vi.fn(),
}));
const talkOutcome = vi.hoisted(() => vi.fn());
const waitTurn = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), api }));
vi.mock("../pty", () => ({ killTerminal: pty.killTerminal, startReviewerTerminal: pty.startReviewerTerminal, isTerminalRunning: pty.isTerminalRunning }));
vi.mock("../modules/review/turns", () => ({ talkOutcome, waitTurn }));
vi.mock("../async", async (importOriginal) => ({ ...(await importOriginal<typeof import("../async")>()), readWithRetry: (read: () => Promise<unknown>) => read() }));

import { interruptReview, isLoopActive, onLoopFinished, opensDiffWindow, reviewLimit, startQueueReview, startReview, subscribeReviewRun, waitLoopEnd, type LoopRun } from "../modules/review/loop";

const AUTHOR = "author-1";
let authorSeq = 0;

function review(over: Partial<Review> = {}): Review {
  return {
    authorId: AUTHOR,
    reviewerId: "reviewer-1",
    cwd: "C:/p",
    projectKey: "p",
    agent: null,
    change: null,
    queue: true,
    phase: "loop",
    stopReason: null,
    iteration: 0,
    maxIterations: 3,
    threads: [],
    nextRemark: 1,
    nextComment: 1,
    snapshot: 1,
    approvedSnapshot: null,
    commitMessage: null,
    startedAt: 0,
    updatedAt: 0,
    ...over,
  };
}

const verdict = (approved: boolean, r: Review, open = approved ? 0 : 1): ReviewerTurn => ({ kind: "verdict", approved, open, review: r });

/** Chaque test a son auteur : une boucle d'un test précédent ne gêne pas le suivant. */
function request(agent: string | null = null) {
  const authorId = `${AUTHOR}-${++authorSeq}`;
  return { authorId, cwd: "C:/p", projectKey: "p", agent };
}

beforeEach(() => {
  vi.clearAllMocks();
  api.reviewStart.mockImplementation(async (authorId: string, reviewerId: string, _cwd: string, _key: string, agent: string | null, queue: boolean) => ({
    review: review({ authorId, reviewerId, agent, queue }),
    config: { projects: {} },
  }));
  api.reviewFirstMessage.mockResolvedValue("premier message");
  api.reviewAuthorMessage.mockResolvedValue(null);
  api.reviewAuthorTurn.mockResolvedValue(true);
  api.reviewReviewerFollowup.mockResolvedValue("suite");
  api.reviewCancelCheck.mockResolvedValue(undefined);
  api.reviewList.mockResolvedValue([]);
  pty.isTerminalRunning.mockReturnValue(false);
  pty.startReviewerTerminal.mockResolvedValue({});
  pty.killTerminal.mockResolvedValue(undefined);
  talkOutcome.mockResolvedValue("done");
});

describe("review en mode file", () => {
  it("approuvée : issue exposée, reviewer fermé, pas de fenêtre de diff", async () => {
    const req = request();
    api.reviewReviewerTurn.mockImplementation(async (authorId: string) => verdict(true, review({ authorId })));
    api.reviewStopLoop.mockImplementation(async (authorId: string, reason: string) =>
      review({ authorId, reviewerId: "rev", phase: "diff", stopReason: reason as Review["stopReason"] }),
    );
    const finished: Array<[string, Review | null]> = [];
    const off = onLoopFinished((_id, reason, r) => finished.push([reason, r]));

    const started = await startQueueReview(req);
    expect(api.reviewStart).toHaveBeenCalledWith(req.authorId, started.reviewerId, "C:/p", "p", null, true);
    expect(started.maxIterations).toBe(3);
    await expect(started.outcome).resolves.toEqual({ kind: "approved", iterations: 1 });
    expect(pty.startReviewerTerminal).toHaveBeenCalledTimes(1);
    off();

    expect(pty.killTerminal).toHaveBeenCalledWith("rev");
    expect(finished).toHaveLength(1);
    expect(finished[0][0]).toBe("approved");
    expect(opensDiffWindow(finished[0][1])).toBe(false);
  });

  it("non approuvée après N itérations : le reviewer reste ouvert", async () => {
    const req = request("securite");
    let pass = 0;
    api.reviewReviewerTurn.mockImplementation(async (authorId: string) => verdict(false, review({ authorId, iteration: pass++, maxIterations: 2 })));
    api.reviewAuthorMessage.mockResolvedValue("[Review] remarques");
    api.reviewStopLoop.mockImplementation(async (authorId: string) => review({ authorId, phase: "diff", iteration: 1, maxIterations: 2 }));
    const seen: number[] = [];

    const started = await startQueueReview(req);
    const off = subscribeReviewRun(req.authorId, (run: LoopRun | null) => run && seen.push(run.iteration + 1));
    await expect(started.outcome).resolves.toEqual({ kind: "notApproved", reason: "maxIterations", iterations: 2 });
    off();

    expect(api.reviewStart.mock.calls[0][4]).toBe("securite");
    expect(seen).toContain(2);
    // Au plus `maxIterations` passages du reviewer, jamais « itération 3 sur 2 ».
    expect(api.reviewReviewerTurn).toHaveBeenCalledTimes(2);
    expect(Math.max(...seen)).toBe(2);
    expect(pty.killTerminal).not.toHaveBeenCalled();
  });

  it("reviewer spécialisé introuvable : rien n'est lancé", async () => {
    const req = request("supprime");
    api.reviewStart.mockRejectedValueOnce('{"uiError":"review.unknownAgent","params":{"name":"supprime","names":"a"}}');
    const started = await startQueueReview(req);
    expect(started.reviewerId).toBeNull();
    await expect(started.outcome).resolves.toEqual({ kind: "reviewerMissing", agent: "supprime" });
    expect(pty.startReviewerTerminal).not.toHaveBeenCalled();
  });

  it("autre erreur au lancement (rien à relire) : rejetée", async () => {
    api.reviewStart.mockRejectedValueOnce('{"uiError":"review.nothingToReview","params":{}}');
    await expect(startQueueReview(request())).rejects.toContain("nothingToReview");
  });
});

describe("/pair-review tapé", () => {
  it("n'est pas en mode file : fenêtre de diff, reviewer gardé", async () => {
    const req = request();
    api.reviewReviewerTurn.mockImplementation(async (authorId: string) => verdict(true, review({ authorId, queue: false })));
    api.reviewStopLoop.mockImplementation(async (authorId: string) => review({ authorId, queue: undefined, phase: "diff" }));
    const done = new Promise<Review | null>((resolve) => {
      const off = onLoopFinished((_id, _reason, r) => {
        off();
        resolve(r);
      });
    });
    await startReview(req);
    expect(api.reviewStart.mock.calls[0][5]).toBe(false);
    expect(opensDiffWindow(await done)).toBe(true);
    expect(pty.killTerminal).not.toHaveBeenCalled();
  });
});

describe("limite d'utilisation pendant une review de file", () => {
  /** `waitTurn` en attente : résolue par le test (relance de la conversation, fin du tour). */
  function pendingWait() {
    let resolve!: (o: string) => void;
    let signal!: AbortSignal;
    waitTurn.mockImplementationOnce((_id: string, s: AbortSignal) => {
      signal = s;
      return new Promise((r) => {
        resolve = r;
        s.addEventListener("abort", () => r("failed"));
      });
    });
    return { resolve: (o: string) => resolve(o), signal: () => signal };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("reviewer limité : la boucle attend sa relance, puis lit la réponse au dernier message", async () => {
    const req = request();
    talkOutcome.mockResolvedValueOnce("limit");
    const wait = pendingWait();
    api.reviewReviewerTurn.mockImplementation(async (authorId: string) => verdict(true, review({ authorId })));
    api.reviewStopLoop.mockImplementation(async (authorId: string) => review({ authorId, phase: "diff" }));

    const started = await startQueueReview(req);
    await flush();
    expect(reviewLimit(req.authorId)).toEqual({ role: "reviewer", sessionId: started.reviewerId, prompt: "premier message" });
    expect(api.reviewReviewerTurn).not.toHaveBeenCalled();
    expect(api.reviewStopLoop).not.toHaveBeenCalled();

    wait.resolve("done");
    await expect(started.outcome).resolves.toEqual({ kind: "approved", iterations: 1 });
    expect(api.reviewReviewerTurn).toHaveBeenCalledWith(req.authorId, "");
    expect(reviewLimit(req.authorId)).toBeNull();
  });

  it("auteur limité : la boucle attend sa relance (encore limité → attend encore), puis lit sa réponse", async () => {
    const req = request();
    api.reviewReviewerTurn.mockImplementation(async (authorId: string) => verdict(true, review({ authorId })));
    api.reviewAuthorMessage.mockResolvedValue("[Review] remarque non bloquante");
    api.reviewStopLoop.mockImplementation(async (authorId: string, reason: string) => review({ authorId, phase: "diff", stopReason: reason as Review["stopReason"] }));
    talkOutcome.mockImplementation(async (id: string) => (id === req.authorId ? "limit" : "done"));
    const first = pendingWait();
    const second = pendingWait();

    const started = await startQueueReview(req);
    await flush();
    expect(reviewLimit(req.authorId)).toMatchObject({ role: "author", sessionId: req.authorId });
    first.resolve("limit");
    await flush();
    expect(reviewLimit(req.authorId)).toMatchObject({ role: "author" });
    expect(api.reviewAuthorTurn).not.toHaveBeenCalled();
    second.resolve("done");

    await expect(started.outcome).resolves.toEqual({ kind: "approved", iterations: 1 });
    expect(api.reviewAuthorTurn).toHaveBeenCalledWith(req.authorId, "");
    expect(waitTurn).toHaveBeenCalledTimes(2);
  });

  it("« Interrompre » pendant l'attente : la boucle s'arrête, interrompue", async () => {
    const req = request();
    talkOutcome.mockResolvedValueOnce("limit");
    const wait = pendingWait();
    api.reviewStopLoop.mockImplementation(async (authorId: string, reason: string) => review({ authorId, phase: "diff", stopReason: reason as Review["stopReason"] }));

    const started = await startQueueReview(req);
    await flush();
    interruptReview(req.authorId);
    await expect(started.outcome).resolves.toMatchObject({ kind: "notApproved", reason: "interrupted" });
    expect(wait.signal().aborted).toBe(true);
  });

  it("« Interrompre » pendant un tour qui ne finit jamais : la boucle s'arrête", async () => {
    const req = request();
    talkOutcome.mockImplementationOnce((_id: string, _cwd: string, _p: string, _first: boolean, s: AbortSignal) => new Promise((r) => s.addEventListener("abort", () => r("failed"))));
    api.reviewStopLoop.mockImplementation(async (authorId: string) => review({ authorId, phase: "diff" }));

    const started = await startQueueReview(req);
    await flush();
    interruptReview(req.authorId);
    await expect(started.outcome).resolves.toMatchObject({ kind: "notApproved", reason: "interrupted" });
    expect(api.reviewStopLoop).toHaveBeenCalledWith(req.authorId, "interrupted");
    expect(api.reviewReviewerTurn).not.toHaveBeenCalled();
  });

  it("/pair-review tapé : la limite arrête la boucle comme avant", async () => {
    const req = request();
    talkOutcome.mockResolvedValueOnce("limit");
    api.reviewStopLoop.mockImplementation(async (authorId: string) => review({ authorId, queue: false, phase: "diff" }));
    const reason = new Promise<string>((resolve) => {
      const off = onLoopFinished((_id, r) => {
        off();
        resolve(r);
      });
    });
    await startReview(req);
    // Reviewer tout juste lancé : l'échec du premier échange est « reviewerStart ».
    expect(await reason).toBe("reviewerStart");
    expect(waitTurn).not.toHaveBeenCalled();
  });
});

it("boucle active dès la préparation de la review, jusqu'à son échec", async () => {
  const req = request();
  let fail = (_: string) => {};
  api.reviewStart.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
  const started = startReview(req);
  expect(isLoopActive(req.authorId)).toBe(true);
  const ended = waitLoopEnd(req.authorId);
  fail("rien à relire");
  await expect(started).rejects.toBe("rien à relire");
  await ended;
  expect(isLoopActive(req.authorId)).toBe(false);
});
