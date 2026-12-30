import { describe, expect, it } from "vitest";
import type { Lot, ReviewerAgent, Ticket, TicketGroup } from "../api";
import {
  activeReview,
  addLot,
  addTicket,
  blockWarning,
  canClear,
  clearQueue,
  commitMessage,
  missingReviewer,
  moveItem,
  newQueue,
  nextStep,
  reduce,
  removeItem,
  toggleTicket,
  reviewOffered,
  runningItem,
  waitsForUser,
  type TicketQueue,
} from "../modules/chantier/queue";
import { LIMIT_MARGIN_MS, LIMIT_RETRY_MS, limitResumeAt } from "../usageLimit";

const GROUPS: Record<string, TicketGroup> = { done: "done", resolved: "done", claimed: "inProgress", wontfix: "wontfix" };
const tk = (n: number, status: string, blockedBy: number[] = []): Ticket => ({
  number: n,
  title: `Ticket ${n}`,
  path: `.scratch/lot/issues/0${n}-t.md`,
  status,
  unknownStatus: false,
  group: GROUPS[status] ?? "todo",
  blockedBy,
  blocked: false,
});
/** Lot avec `blocked` calculé comme le backend. */
const lotOf = (...tickets: Ticket[]): Lot => {
  const finished = (n: number) => ["done", "wontfix"].includes(tickets.find((t) => t.number === n)?.group ?? "");
  return {
    dir: "lot",
    kind: "feature",
    title: "Lot",
    spec: ".scratch/lot/spec.md",
    tickets: tickets.map((t) => ({ ...t, blocked: t.blockedBy.some((n) => !finished(n)) })),
  };
};
const P = (n: number) => `.scratch/lot/issues/0${n}-t.md`;

describe("composer la file", () => {
  const lot = lotOf(tk(1, "done"), tk(2, "ready-for-agent"), tk(3, "ready-for-human"), tk(4, "needs-triage"), tk(5, "wontfix"));

  it("mettre le lot en file : tickets à faire, par numéro, sans ready-for-human", () => {
    const q = addLot(newQueue(null), lot);
    expect(q.items.map((it) => it.number)).toEqual([2, 4]);
    expect(q.items[0]).toMatchObject({ ticket: P(2), lot: "lot", lotTitle: "Lot", title: "Ticket 2", state: "waiting" });
  });

  it("clic sur le rond : ajoute, puis retire tant que le ticket attend", () => {
    const [done, todo] = lot.tickets;
    const q = toggleTicket(newQueue(null), lot, todo);
    expect(q.items.map((it) => it.number)).toEqual([2]);
    expect(toggleTicket(q, lot, todo).items).toEqual([]);
    expect(toggleTicket(q, lot, done)).toBe(q);
    const running = reduce(q, { type: "launched", ticket: P(2), sessionId: "s" });
    expect(toggleTicket(running, lot, todo)).toBe(running);
  });

  it("option inactive : ready-for-human compris", () => {
    const q = addLot(newQueue({ skipHuman: false }), lot);
    expect(q.items.map((it) => it.number)).toEqual([2, 3, 4]);
  });

  it("refuse un doublon, un ticket fait ou wontfix", () => {
    let q = addTicket(newQueue(null), lot, lot.tickets[1]);
    expect(addTicket(q, lot, lot.tickets[1])).toBe(q);
    expect(addTicket(q, lot, lot.tickets[0])).toBe(q);
    expect(addTicket(q, lot, lot.tickets[4])).toBe(q);
    q = addLot(q, lot);
    expect(q.items.map((it) => it.number)).toEqual([2, 4]);
  });

  it("monter, descendre, retirer, vider", () => {
    let q = addLot(newQueue({ skipHuman: false }), lot);
    q = moveItem(q, P(4), -1);
    expect(q.items.map((it) => it.number)).toEqual([2, 4, 3]);
    expect(moveItem(q, P(2), -1)).toBe(q);
    q = removeItem(q, P(4));
    expect(q.items.map((it) => it.number)).toEqual([2, 3]);
    q = reduce(q, { type: "launched", ticket: P(2), sessionId: "s" });
    expect(removeItem(q, P(2))).toBe(q);
    expect(canClear(q)).toBe(false);
    q = reduce(q, { type: "ticketDone", ticket: P(2) });
    expect(clearQueue(q).items).toEqual([]);
  });

  it("avertit d'un blocage que la file ne lèvera pas", () => {
    const l = lotOf(tk(1, "ready-for-agent"), tk(2, "ready-for-agent", [1]), tk(3, "ready-for-agent", [1, 2]), tk(4, "done"), tk(5, "ready-for-agent", [4]));
    let q = addTicket(newQueue(null), l, l.tickets[2]);
    q = addTicket(q, l, l.tickets[0]);
    q = addTicket(q, l, l.tickets[4]);
    expect(blockWarning(q, 0, [l])).toEqual([1, 2]);
    expect(blockWarning(moveItem(q, P(1), -1), 1, [l])).toEqual([2]);
    expect(blockWarning(q, 2, [l])).toEqual([]);
  });
});

describe("avancer", () => {
  const start = (q: TicketQueue) => reduce(q, { type: "start" });

  it("lance le premier ticket en attente, attend pendant qu'il tourne, termine à la fin", () => {
    const lot = lotOf(tk(1, "ready-for-agent"), tk(2, "ready-for-agent"));
    let q = start(addLot(newQueue(null), lot));
    expect(q.status.kind).toBe("running");
    const step = nextStep(q, [lot]);
    expect(step).toMatchObject({ kind: "launch", index: 0, ticket: { number: 1 } });
    q = reduce(q, { type: "launched", ticket: P(1), sessionId: "s1" });
    expect(nextStep(q, [lot])).toEqual({ kind: "wait" });
    q = reduce(q, { type: "ticketDone", ticket: P(1), commit: "abc123" });
    expect(q.items[0]).toMatchObject({ state: "done", commit: "abc123" });
    expect(nextStep(q, [lot])).toMatchObject({ kind: "launch", index: 1 });
    q = reduce(reduce(q, { type: "launched", ticket: P(2), sessionId: "s2" }), { type: "ticketDone", ticket: P(2) });
    expect(nextStep(q, [lot])).toEqual({ kind: "finish" });
    expect(reduce(q, { type: "finish" }).status.kind).toBe("finished");
  });

  it("saute un ticket déjà fait et un ticket devenu ready-for-human", () => {
    const before = lotOf(tk(1, "ready-for-agent"), tk(2, "ready-for-agent"));
    const q = start(addLot(newQueue(null), before));
    const after = lotOf(tk(1, "done"), tk(2, "ready-for-human"));
    expect(nextStep(q, [after])).toEqual({ kind: "skip", index: 0, as: "alreadyDone" });
    const q2 = reduce(q, { type: "skip", ticket: P(1), as: "alreadyDone" });
    expect(nextStep(q2, [after])).toEqual({ kind: "skip", index: 1, as: "skipped" });
    // Option inactive : lancé.
    expect(nextStep({ ...q2, options: { ...q2.options, skipHuman: false } }, [after])).toMatchObject({ kind: "launch", index: 1 });
  });

  it("s'arrête sur un ticket bloqué ou disparu", () => {
    const lot = lotOf(tk(1, "ready-for-human"), tk(2, "ready-for-agent", [1]));
    const q = start(addTicket(newQueue(null), lot, lot.tickets[1]));
    expect(nextStep(q, [lot])).toEqual({ kind: "stop", reason: { code: "blocked", ticket: 2, by: [1] } });
    expect(nextStep(q, [])).toEqual({ kind: "stop", reason: { code: "missing", ticket: 2 } });
    expect(reduce(q, { type: "halt", reason: { code: "missing", ticket: 2 } }).status).toEqual({ kind: "stopped", reason: { code: "missing", ticket: 2 } });
  });

  it("échec : la file s'arrête ; Reprendre relance le ticket, compté réussi s'il a été fini à la main", () => {
    const lot = lotOf(tk(1, "ready-for-agent"), tk(2, "ready-for-agent"));
    let q = reduce(start(addLot(newQueue(null), lot)), { type: "launched", ticket: P(1), sessionId: "s1" });
    q = reduce(q, { type: "ticketFailed", ticket: P(1), reason: { code: "notDone", ticket: 1 } });
    expect(q.status).toEqual({ kind: "stopped", reason: { code: "notDone", ticket: 1 } });
    expect(q.items[0].state).toBe("failed");
    q = start(q);
    expect(q.items[0]).toMatchObject({ state: "waiting", sessionId: "s1" });
    expect(nextStep(q, [lot])).toMatchObject({ kind: "launch", index: 0 });
    expect(nextStep(q, [lotOf(tk(1, "done"), tk(2, "ready-for-agent"))])).toEqual({ kind: "doneByHand", index: 0 });
  });

  it("échec de lancement : arrêt avec l'erreur", () => {
    const lot = lotOf(tk(1, "ready-for-agent"));
    const q = reduce(start(addLot(newQueue(null), lot)), { type: "launchFailed", ticket: P(1), error: "pas démarré" });
    expect(q.status).toEqual({ kind: "stopped", reason: { code: "launchFailed", ticket: 1, error: "pas démarré" } });
  });
});

describe("pause, arrêt, attente de l'utilisateur", () => {
  const lot = lotOf(tk(1, "ready-for-agent"), tk(2, "ready-for-agent"));
  const running = () => reduce(reduce(addLot(newQueue(null), lot), { type: "start" }), { type: "launched", ticket: P(1), sessionId: "s1" });

  it("Pause pendant un ticket : appliquée à sa fin", () => {
    let q = reduce(running(), { type: "pause" });
    expect(q.status.kind).toBe("running");
    expect(q.then).toBe("pause");
    q = reduce(q, { type: "ticketDone", ticket: P(1) });
    expect(q.status).toEqual({ kind: "paused", reason: { code: "user" } });
    expect(q.then).toBeNull();
  });

  it("Arrêter pendant un ticket : appliqué à sa fin, même en échec", () => {
    let q = reduce(running(), { type: "stop" });
    q = reduce(q, { type: "ticketDone", ticket: P(1) });
    expect(q.status).toEqual({ kind: "stopped", reason: { code: "user" } });
    const failed = reduce(reduce(running(), { type: "stop" }), { type: "ticketFailed", ticket: P(1), reason: { code: "notDone", ticket: 1 } });
    expect(failed.status).toEqual({ kind: "stopped", reason: { code: "notDone", ticket: 1 } });
  });

  it("fin de tour sans done : pause, repart quand la conversation retravaille puis finit", () => {
    let q = reduce(running(), { type: "needsUser", ticket: P(1), reason: { code: "notDone", ticket: 1 } });
    expect(q.status).toEqual({ kind: "paused", reason: { code: "notDone", ticket: 1 } });
    expect(waitsForUser(q.status)).toBe(true);
    expect(q.items[0].state).toBe("running");
    q = reduce(q, { type: "working", ticket: P(1) });
    expect(q.status.kind).toBe("running");
    q = reduce(reduce(q, { type: "needsUser", ticket: P(1), reason: { code: "notDone", ticket: 1 } }), { type: "ticketDone", ticket: P(1) });
    expect(q.status.kind).toBe("running");
    expect(q.items[0].state).toBe("done");
  });

  it("pas à pas : pause après chaque ticket réussi, Reprendre lance le suivant, pas de pause après le dernier", () => {
    let q = reduce(reduce(reduce(addLot(newQueue({ stepByStep: true }), lot), { type: "start" }), { type: "launched", ticket: P(1), sessionId: "s1" }), {
      type: "ticketDone",
      ticket: P(1),
      commit: "abc123",
    });
    expect(q.status).toEqual({ kind: "paused", reason: { code: "step", ticket: 1 } });
    expect(waitsForUser(q.status)).toBe(false);
    q = reduce(q, { type: "start" });
    expect(q.status.kind).toBe("running");
    expect(nextStep(q, [lot])).toMatchObject({ kind: "launch", index: 1 });
    q = reduce(reduce(q, { type: "launched", ticket: P(2), sessionId: "s2" }), { type: "ticketDone", ticket: P(2) });
    expect(q.status.kind).toBe("running");
    expect(nextStep(q, [lot])).toEqual({ kind: "finish" });
  });

  it("pas à pas : Arrêter demandé l'emporte, un échec arrête toujours", () => {
    const step = () => reduce(reduce(addLot(newQueue({ stepByStep: true }), lot), { type: "start" }), { type: "launched", ticket: P(1), sessionId: "s1" });
    expect(reduce(reduce(step(), { type: "stop" }), { type: "ticketDone", ticket: P(1) }).status).toEqual({ kind: "stopped", reason: { code: "user" } });
    expect(reduce(step(), { type: "ticketFailed", ticket: P(1), reason: { code: "notDone", ticket: 1 } }).status.kind).toBe("stopped");
  });

  it("Annuler : la file continue après le ticket", () => {
    let q = reduce(reduce(running(), { type: "stop" }), { type: "keepGoing" });
    expect(q.then).toBeNull();
    q = reduce(q, { type: "ticketDone", ticket: P(1) });
    expect(q.status.kind).toBe("running");
    const idle = running();
    expect(reduce(idle, { type: "keepGoing" })).toBe(idle);
  });

  it("sans ticket en cours : pause et arrêt immédiats", () => {
    const q = reduce(addLot(newQueue(null), lot), { type: "start" });
    expect(reduce(q, { type: "pause" }).status).toEqual({ kind: "paused", reason: { code: "user" } });
    expect(reduce(q, { type: "stop" }).status).toEqual({ kind: "stopped", reason: { code: "user" } });
  });

  it("permission : pause, puis reprise seule quand la conversation retravaille", () => {
    let q = reduce(running(), { type: "needsUser", ticket: P(1), reason: { code: "waitingUser", ticket: 1 } });
    expect(q.status).toEqual({ kind: "paused", reason: { code: "waitingUser", ticket: 1 } });
    expect(reduce(q, { type: "start" }).status.kind).toBe("paused");
    q = reduce(q, { type: "working", ticket: P(1) });
    expect(q.status.kind).toBe("running");
    // Pause de l'utilisateur : « working » ne la lève pas.
    const paused = reduce(reduce(addLot(newQueue(null), lot), { type: "start" }), { type: "pause" });
    expect(reduce(paused, { type: "working", ticket: P(1) })).toBe(paused);
  });

  it("au redémarrage, une file en marche revient en pause", () => {
    expect(reduce(running(), { type: "restarted" }).status).toEqual({ kind: "paused", reason: { code: "restarted" } });
    const ready = addLot(newQueue(null), lot);
    expect(reduce(ready, { type: "restarted" })).toBe(ready);
  });
});

describe("limite d'utilisation", () => {
  const lot = lotOf(tk(1, "ready-for-agent"));
  const running = (resumeAfterLimit = true) =>
    reduce(reduce(addLot(newQueue({ resumeAfterLimit }), lot), { type: "start" }), { type: "launched", ticket: P(1), sessionId: "s1" });
  const now = 1_000_000;

  it("option active : attente jusqu'à la remise à zéro + marge, ou nouvel essai", () => {
    expect(reduce(running(), { type: "rateLimited", ticket: P(1), until: now + 5000, now }).status).toEqual({
      kind: "waitingLimit",
      until: now + 5000 + LIMIT_MARGIN_MS,
      known: true,
    });
    expect(reduce(running(), { type: "rateLimited", ticket: P(1), until: null, now }).status).toEqual({ kind: "waitingLimit", until: now + LIMIT_RETRY_MS, known: false });
    // Heure passée : inconnue.
    expect(reduce(running(), { type: "rateLimited", ticket: P(1), until: now - 1, now }).status).toMatchObject({ known: false });
  });

  it("ticket qui n'est plus en cours : file inchangée", () => {
    const two = reduce(addLot(newQueue({}), lotOf(tk(1, "ready-for-agent"), tk(2, "ready-for-agent"))), { type: "start" });
    const first = reduce(two, { type: "launched", ticket: P(1), sessionId: "s1" });
    const between = reduce(first, { type: "ticketDone", ticket: P(1) });
    const second = reduce(between, { type: "launched", ticket: P(2), sessionId: "s2" });
    const late = { type: "rateLimited", ticket: P(1), until: null, now } as const;
    expect(reduce(between, late)).toBe(between);
    expect(reduce(second, late)).toBe(second);
  });

  it("option inactive : pause, levée quand la conversation retravaille (pas par Reprendre)", () => {
    const paused = reduce(running(false), { type: "rateLimited", ticket: P(1), until: now + 5000, now });
    expect(paused.status).toEqual({ kind: "paused", reason: { code: "limit" } });
    expect(reduce(paused, { type: "start" }).status.kind).toBe("paused");
    expect(reduce(paused, { type: "working", ticket: P(1) }).status.kind).toBe("running");
  });

  it("reprise : la conversation retravaille, ou nouvelle attente", () => {
    const waiting = reduce(running(), { type: "rateLimited", ticket: P(1), until: null, now });
    expect(reduce(waiting, { type: "working", ticket: P(1) }).status.kind).toBe("running");
    expect(reduce(waiting, { type: "limitRetry", until: now + 1 }).status).toEqual({ kind: "waitingLimit", until: now + 1, known: false });
    expect(reduce(waiting, { type: "stop" }).status).toEqual({ kind: "stopped", reason: { code: "user" } });
    // Repartie entre-temps : pas de nouvelle attente.
    expect(reduce(running(), { type: "limitRetry", until: now + 1 }).status).toEqual({ kind: "running" });
  });

  it("heure de reprise : fenêtre pleine la plus tardive", () => {
    const s = (n: number) => n / 1000;
    const w = (used: number, at: number) => ({ usedPercentage: used, resetsAt: s(at) });
    expect(limitResumeAt({ fiveHour: w(100, now + 10_000), sevenDay: w(40, now + 99_000), at: now }, now)).toBe(now + 10_000);
    expect(limitResumeAt({ fiveHour: w(80, now + 10_000), sevenDay: w(100, now + 99_000), at: now }, now)).toBe(now + 99_000);
    expect(limitResumeAt({ fiveHour: w(100, now + 10_000), sevenDay: w(100, now + 99_000), at: now }, now)).toBe(now + 99_000);
    expect(limitResumeAt({ fiveHour: w(60, now + 10_000), sevenDay: null, at: now }, now)).toBeNull();
    expect(limitResumeAt({ fiveHour: w(100, now - 10_000), sevenDay: null, at: now }, now)).toBeNull();
    expect(limitResumeAt(null, now)).toBeNull();
  });
});

describe("commit", () => {
  it("message : numéro, titre, chemin du ticket", () => {
    const lot = lotOf(tk(4, "ready-for-agent"));
    const it = addLot(newQueue(null), lot).items[0];
    expect(commitMessage(it)).toBe("04 Ticket 4\n\nChantier : .scratch/lot/issues/04-t.md");
  });
});

describe("review avant le commit", () => {
  const lot = lotOf(tk(1, "ready-for-agent"), tk(2, "ready-for-agent"));
  const base = { agent: null };
  const security = { agent: "security" };
  /** Ticket 1 passé à done, review lancée (3 itérations au plus). */
  const reviewing = (opts = {}) => {
    let q = reduce(addLot(newQueue({ review: security, ...opts }), lot), { type: "start" });
    q = reduce(q, { type: "launched", ticket: P(1), sessionId: "s1" });
    return reduce(q, { type: "reviewStarted", ticket: P(1), agent: "security", max: 3, reviewerId: "r1" });
  };

  it("option : aucune par défaut, ignorée sans module Review (valeur conservée), sans gestion de versions, ou en git sans commit", () => {
    expect(newQueue(null).options.review).toBeNull();
    const opts = newQueue({ review: security }).options;
    expect(activeReview(opts, { reviewEnabled: true, vcs: "git" })).toEqual(security);
    expect(activeReview(opts, { reviewEnabled: true, vcs: "p4" })).toEqual(security);
    expect(activeReview(opts, { reviewEnabled: false, vcs: "git" })).toBeNull();
    expect(opts.review).toEqual(security);
    expect(activeReview(opts, { reviewEnabled: true, vcs: "none" })).toBeNull();
    expect(activeReview(opts, { reviewEnabled: true, vcs: null })).toBeNull();
    expect(activeReview({ ...opts, commit: false }, { reviewEnabled: true, vcs: "git" })).toBeNull();
    expect(activeReview({ ...opts, commit: false }, { reviewEnabled: true, vcs: "p4" })).toEqual(security);
    expect(activeReview({ ...opts, review: null }, { reviewEnabled: true, vcs: "git" })).toBeNull();
    expect(reviewOffered({ reviewEnabled: false, vcs: "git" })).toBe(false);
    expect(reviewOffered({ reviewEnabled: true, vcs: "none" })).toBe(false);
  });

  it("reviewer spécialisé introuvable : signalé (Démarrer, avant une review), jamais pour le reviewer de base", () => {
    const agent = (name: string, extra: Partial<ReviewerAgent> = {}): ReviewerAgent =>
      ({ name, description: "", model: null, location: "project", path: `${name}.md`, masked: false, error: null, ...extra }) as ReviewerAgent;
    expect(missingReviewer(security, [agent("security")])).toBeNull();
    expect(missingReviewer(security, [agent("perf")])).toBe("security");
    expect(missingReviewer(security, [agent("security", { masked: true })])).toBe("security");
    expect(missingReviewer(base, [])).toBeNull();
    expect(missingReviewer(null, [])).toBeNull();
    // Avant une review : la file s'arrête.
    const q = reduce(reviewing(), { type: "ticketFailed", ticket: P(1), reason: { code: "reviewerMissing", agent: "security" } });
    expect(q.status).toEqual({ kind: "stopped", reason: { code: "reviewerMissing", agent: "security" } });
  });

  it("ticket done → étape review (itération / maximum), le ticket reste en cours", () => {
    let q = reviewing();
    expect(q.items[0]).toMatchObject({ state: "reviewing", review: { agent: "security", reviewerId: "r1", iteration: 1, max: 3 } });
    expect(runningItem(q)?.ticket).toBe(P(1));
    expect(nextStep(q, [lot])).toEqual({ kind: "wait" });
    expect(removeItem(q, P(1))).toBe(q);
    expect(canClear(q)).toBe(false);
    q = reduce(q, { type: "reviewIteration", ticket: P(1), iteration: 2 });
    expect(q.items[0].review).toMatchObject({ iteration: 2, max: 3 });
  });

  it("approuvée → commit (avec la ligne Review) puis ticket suivant", () => {
    let q = reduce(reduce(reviewing(), { type: "reviewIteration", ticket: P(1), iteration: 2 }), { type: "reviewApproved", ticket: P(1) });
    expect(q.status.kind).toBe("running");
    expect(commitMessage(q.items[0])).toBe("01 Ticket 1\n\nChantier : .scratch/lot/issues/01-t.md\nReview : approuvée (security, 2 itérations)");
    q = reduce(q, { type: "ticketDone", ticket: P(1), commit: "abc123" });
    expect(q.items[0]).toMatchObject({ state: "done", commit: "abc123" });
    expect(nextStep(q, [lot])).toMatchObject({ kind: "launch", index: 1 });
    const approvedBase = { ...q.items[0], review: { agent: null, iteration: 1, max: 3, outcome: "approved" as const } };
    expect(commitMessage(approvedBase)).toContain("Review : approuvée (reviewer de base, 1 itération)");
  });

  it("non approuvée → En pause ; Reprendre → commit tel quel puis suivant", () => {
    let q = reduce(reviewing(), { type: "reviewRejected", ticket: P(1) });
    expect(q.status).toEqual({ kind: "paused", reason: { code: "reviewNotApproved", ticket: 1 } });
    expect(waitsForUser(q.status)).toBe(false);
    expect(q.items[0]).toMatchObject({ state: "reviewing", review: { outcome: "notApproved" } });
    // La boucle ne repart pas d'elle-même.
    expect(reduce(q, { type: "working", ticket: P(1) })).toBe(q);
    q = reduce(q, { type: "start" });
    expect(q.status.kind).toBe("running");
    expect(nextStep(q, [lot])).toEqual({ kind: "acceptReview", index: 0 });
    expect(commitMessage(q.items[0])).toBe("01 Ticket 1\n\nChantier : .scratch/lot/issues/01-t.md\nReview : non approuvée, reprise à la main");
    q = reduce(q, { type: "ticketDone", ticket: P(1), commit: "def456" });
    expect(q.items[0].state).toBe("done");
    expect(nextStep(q, [lot])).toMatchObject({ kind: "launch", index: 1 });
  });

  it("non approuvée avec Arrêter demandé : arrêtée, avec la raison de la review", () => {
    const q = reduce(reduce(reviewing(), { type: "stop" }), { type: "reviewRejected", ticket: P(1) });
    expect(q.status).toEqual({ kind: "stopped", reason: { code: "reviewNotApproved", ticket: 1 } });
    expect(q.then).toBeNull();
  });

  it("permission ou question pendant la review : pause levée quand la boucle repart, pas par Reprendre", () => {
    let q = reduce(reviewing(), { type: "needsUser", ticket: P(1), reason: { code: "reviewWaitingUser", ticket: 1 } });
    expect(q.status).toEqual({ kind: "paused", reason: { code: "reviewWaitingUser", ticket: 1 } });
    expect(waitsForUser(q.status)).toBe(true);
    expect(reduce(q, { type: "start" }).status.kind).toBe("paused");
    q = reduce(q, { type: "working", ticket: P(1) });
    expect(q.status.kind).toBe("running");
    // Approuvée pendant la pause : la file repart.
    const paused = reduce(reviewing(), { type: "needsUser", ticket: P(1), reason: { code: "reviewWaitingUser", ticket: 1 } });
    expect(reduce(paused, { type: "reviewApproved", ticket: P(1) }).status.kind).toBe("running");
  });

  it("relance du ticket : la review précédente est oubliée", () => {
    const q = reduce(reduce(reviewing(), { type: "requeue", ticket: P(1) }), { type: "launched", ticket: P(1), sessionId: "s2" });
    expect(q.items[0].review).toBeUndefined();
    expect(commitMessage(q.items[0])).toBe("01 Ticket 1\n\nChantier : .scratch/lot/issues/01-t.md");
  });
});
