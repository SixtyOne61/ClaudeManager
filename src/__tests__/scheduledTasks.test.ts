import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { VcsKind } from "../api";
import { EN } from "../i18n/en";
import { FR } from "../i18n/fr";
import { cleanPrompt } from "../modules/scheduledTasks/prompt";
import { afterRestart, conversationOf, filterRuns, isTaskActive, markRead, newRuns, nextRun, pruneRuns, reduceRuns, removeRun, shownRun, unreadCount, type Run } from "../modules/scheduledTasks/runs";
import { lastDue, nextDue, saveTask, takeDue } from "../modules/scheduledTasks/schedule";
import { actionAllowed, globalAllowed, taskProblems, type Frequency, type ScheduledTask } from "../modules/scheduledTasks/task";
import { TEMPLATES } from "../modules/scheduledTasks/templates";

// Heure locale fixée : les changements d'heure testés sont ceux de Paris (29 mars et 25 octobre 2026).
beforeAll(() => void vi.stubEnv("TZ", "Europe/Paris"));
afterAll(() => void vi.unstubAllEnvs());

/** Heure locale « 2026-04-30 09:00 » en ms. */
const at = (s: string) => new Date(s.replace(" ", "T")).getTime();
const utc = (s: string) => Date.parse(s);
const daily = (hour: number, minute = 0): Frequency => ({ kind: "daily", hour, minute });
const weekly = (days: number[], hour = 9): Frequency => ({ kind: "weekly", days, hour, minute: 0 });
const monthly = (day: number, hour = 9): Frequency => ({ kind: "monthly", day, hour, minute: 0 });

const task = (over: Partial<ScheduledTask> = {}): ScheduledTask => ({
  id: "t1",
  name: "Résumé",
  prompt: "Résume la semaine",
  projects: ["a"],
  action: "report",
  reportScope: "perProject",
  frequency: daily(9),
  permissionMode: "auto",
  enabled: true,
  handledUntil: at("2026-06-01 12:00"),
  ...over,
});

let seq = 0;
const runsOf = (tk: ScheduledTask, scheduledFor: number | null = null) => newRuns(tk, scheduledFor, 1000, () => `r${++seq}`);

describe("exécution montrée pour la tâche", () => {
  const end = (runs: Run[], i: number, ok: boolean) => {
    const on = reduceRuns(runs, runs[i].id, { type: "start", now: 1 });
    return reduceRuns(on, runs[i].id, ok ? { type: "finish", report: { text: "x", warnings: [] }, now: 2 } : { type: "fail", reason: { code: "closed" }, now: 2 });
  };

  it("celle qui tourne, sinon la prochaine, sinon l'échec du dernier passage", () => {
    let runs = runsOf(task({ projects: ["a", "b", "c"] }));
    const shown = () => shownRun(runs, "t1")?.projects[0];
    expect(shown()).toBe("a");
    runs = end(runs, 0, true);
    expect(shown()).toBe("b");
    runs = end(runs, 1, false);
    expect(shown()).toBe("c");
    runs = end(runs, 2, true);
    expect(shown()).toBe("b");
    // Passage suivant, tout réussi : l'ancien échec ne compte plus.
    runs = [...runs, ...newRuns(task(), null, 5000, () => "n")];
    runs = end(runs, 3, true);
    expect(shownRun(runs, "t1")?.id).toBe("n");
    expect(shownRun(runs, "autre")).toBeUndefined();
  });
});

describe("prochaine échéance", () => {
  it("chaque jour : aujourd'hui, sinon demain ; strictement après", () => {
    expect(nextDue(daily(9), at("2026-06-01 08:00"))).toBe(at("2026-06-01 09:00"));
    expect(nextDue(daily(9), at("2026-06-01 09:00"))).toBe(at("2026-06-02 09:00"));
    expect(nextDue(daily(9), at("2026-12-31 10:00"))).toBe(at("2027-01-01 09:00"));
  });

  it("jours de la semaine", () => {
    // Le 1er juin 2026 est un lundi.
    expect(nextDue(weekly([1, 5]), at("2026-06-01 10:00"))).toBe(at("2026-06-05 09:00"));
    expect(nextDue(weekly([1]), at("2026-06-01 10:00"))).toBe(at("2026-06-08 09:00"));
    expect(nextDue(weekly([0]), at("2026-06-01 10:00"))).toBe(at("2026-06-07 09:00"));
    expect(nextDue(weekly([]), at("2026-06-01 10:00"))).toBeNull();
  });

  it("jour du mois, absent : dernier jour du mois", () => {
    expect(nextDue(monthly(1), at("2026-01-01 10:00"))).toBe(at("2026-02-01 09:00"));
    expect(nextDue(monthly(31), at("2026-04-01 00:00"))).toBe(at("2026-04-30 09:00"));
    expect(nextDue(monthly(31), at("2026-04-30 10:00"))).toBe(at("2026-05-31 09:00"));
    expect(nextDue(monthly(31), at("2026-01-31 10:00"))).toBe(at("2026-02-28 09:00"));
    expect(nextDue(monthly(30), at("2028-02-01 00:00"))).toBe(at("2028-02-29 09:00"));
    expect(nextDue(monthly(29), at("2026-02-28 10:00"))).toBe(at("2026-03-29 09:00"));
  });

  it("heure d'été : même heure locale ; une heure inexistante est décalée, une seule fois", () => {
    expect(nextDue(daily(9), utc("2026-03-28T09:00:00Z"))).toBe(utc("2026-03-29T07:00:00Z"));
    const due = nextDue(daily(2, 30), utc("2026-03-28T12:00:00Z"))!;
    expect(due).toBe(utc("2026-03-29T01:30:00Z")); // 3 h 30, heure d'été
    expect(nextDue(daily(2, 30), due)).toBe(utc("2026-03-30T00:30:00Z"));
  });

  it("heure d'hiver : même heure locale ; une heure double ne compte qu'une fois", () => {
    expect(nextDue(daily(9), utc("2026-10-24T08:00:00Z"))).toBe(utc("2026-10-25T08:00:00Z"));
    const due = nextDue(daily(2, 30), utc("2026-10-24T12:00:00Z"))!;
    expect(due).toBe(utc("2026-10-25T00:30:00Z")); // premier 2 h 30
    expect(nextDue(daily(2, 30), due)).toBe(utc("2026-10-26T01:30:00Z"));
    // Au second 2 h 30, l'échéance déjà traitée ne revient pas.
    expect(lastDue(daily(2, 30), due, utc("2026-10-25T01:30:00Z"))).toBeNull();
  });
});

describe("échéances manquées", () => {
  it("la plus récente depuis la dernière traitée", () => {
    expect(lastDue(daily(9), at("2026-06-01 12:00"), at("2026-06-05 08:00"))).toBe(at("2026-06-04 09:00"));
    expect(lastDue(daily(9), at("2026-06-01 12:00"), at("2026-06-02 08:00"))).toBeNull();
    expect(lastDue(monthly(31), at("2026-01-31 12:00"), at("2026-05-31 08:00"))).toBe(at("2026-04-30 09:00"));
    expect(lastDue(monthly(1), at("2025-11-15 12:00"), at("2026-01-01 08:00"))).toBe(at("2025-12-01 09:00"));
    expect(lastDue(weekly([]), 0, at("2026-06-01 12:00"))).toBeNull();
  });

  it("plusieurs échéances manquées : un seul lancement, puis plus rien", () => {
    const now = at("2026-06-10 10:00");
    const first = takeDue([task()], [], now);
    expect(first.due.map((d) => d.scheduledFor)).toEqual([at("2026-06-10 09:00")]);
    expect(first.tasks[0].handledUntil).toBe(at("2026-06-10 09:00"));
    const again = takeDue(first.tasks, [], now);
    expect(again.due).toEqual([]);
    expect(again.tasks).toBe(first.tasks);
  });

  it("à l'heure pile : lancée ; tâche inactive : jamais", () => {
    const now = at("2026-06-02 09:00");
    expect(takeDue([task()], [], now).due).toHaveLength(1);
    expect(takeDue([task({ enabled: false })], [], now).due).toEqual([]);
  });

  it("deux tâches : par heure prévue, puis dans l'ordre de la liste", () => {
    const tasks = [task({ id: "late", frequency: daily(10) }), task({ id: "x" }), task({ id: "y" })];
    expect(takeDue(tasks, [], at("2026-06-02 11:00")).due.map((d) => d.task.id)).toEqual(["x", "y", "late"]);
  });

  it("la même tâche tourne ou attend : échéance ignorée, pas reportée", () => {
    const now = at("2026-06-02 09:00");
    const waiting = runsOf(task());
    const running = reduceRuns(waiting, waiting[0].id, { type: "start", now: 1 });
    for (const runs of [waiting, running]) {
      const r = takeDue([task(), task({ id: "t2" })], runs, now);
      expect(r.due.map((d) => d.task.id)).toEqual(["t2"]);
      expect(takeDue(r.tasks, [], now).due).toEqual([]);
    }
    const ended = reduceRuns(running, running[0].id, { type: "fail", reason: { code: "closed" }, now: 2 });
    expect(takeDue([task()], ended, now).due).toHaveLength(1);
  });

  it("création, réactivation, changement de fréquence : aucun rattrapage", () => {
    const now = at("2026-06-10 10:00");
    const old = task();
    expect(saveTask(null, old, now).handledUntil).toBe(now);
    expect(saveTask(task({ enabled: false }), old, now).handledUntil).toBe(now);
    for (const frequency of [daily(8), daily(9, 5), weekly([1]), monthly(3)]) {
      expect(saveTask(old, { ...old, frequency }, now).handledUntil).toBe(now);
    }
    expect(saveTask(task({ frequency: weekly([1]) }), task({ frequency: weekly([1, 2]) }), now).handledUntil).toBe(now);
    expect(saveTask(task({ frequency: monthly(1) }), task({ frequency: monthly(2) }), now).handledUntil).toBe(now);
  });

  it("autre modification : les échéances restent à traiter", () => {
    const now = at("2026-06-10 10:00");
    const old = task({ frequency: weekly([1, 5]) });
    // `handledUntil` vient de la tâche enregistrée, pas du formulaire.
    const saved = saveTask(old, { ...old, name: "Autre", frequency: weekly([5, 1]), handledUntil: 0 }, now);
    expect(saved).toMatchObject({ name: "Autre", handledUntil: old.handledUntil });
    expect(saveTask(old, { ...old, enabled: false }, now).handledUntil).toBe(old.handledUntil);
  });
});

describe("créer les exécutions", () => {
  it("une par projet, ou une seule pour tous", () => {
    const tk = task({ projects: ["a", "b"] });
    expect(runsOf(tk, 5).map((r) => r.projects)).toEqual([["a"], ["b"]]);
    const [all, ...rest] = runsOf({ ...tk, reportScope: "global" }, 5);
    expect(rest).toEqual([]);
    expect(all).toMatchObject({ taskId: "t1", taskName: "Résumé", projects: ["a", "b"], global: true, scheduledFor: 5, createdAt: 1000, status: { kind: "waiting" } });
    expect(runsOf(task({ projects: [], reportScope: "global" }))).toEqual([]);
  });
});

describe("transitions", () => {
  const report = { text: "Rien à signaler", warnings: [] };
  const reason = { code: "closed" } as const;
  const branchPending = { code: "branchPending", branch: "b" } as const;
  const LIMIT = { type: "rateLimited", until: 50, known: true } as const;

  /** Une exécution dans chaque état. */
  const inState = (kind: Run["status"]["kind"]): Run[] => {
    const runs = runsOf(task());
    const id = runs[0].id;
    if (kind === "waiting") return runs;
    if (kind === "skipped") return reduceRuns(runs, id, { type: "skip", reason: branchPending, now: 3 });
    const running = reduceRuns(runs, id, { type: "start", now: 2 });
    switch (kind) {
      case "running":
        return running;
      case "waitingUser":
        return reduceRuns(running, id, { type: "needsUser" });
      case "waitingLimit":
        return reduceRuns(running, id, LIMIT);
      case "done":
        return reduceRuns(running, id, { type: "finish", report, now: 3 });
      case "failed":
        return reduceRuns(running, id, { type: "fail", reason, now: 3 });
    }
  };
  const apply = (runs: Run[], ev: Parameters<typeof reduceRuns>[2]) => reduceRuns(runs, runs[0].id, ev);

  const ALL = ["waiting", "running", "waitingUser", "waitingLimit", "done", "failed", "skipped"] as const;
  const ENGAGED = ["running", "waitingUser", "waitingLimit"] as const;

  it("chaque événement ne s'applique qu'aux états prévus", () => {
    const cases: [Parameters<typeof reduceRuns>[2], readonly Run["status"]["kind"][], Run["status"]["kind"] | null][] = [
      [{ type: "start", now: 9 }, ["waiting"], "running"],
      [{ type: "launched", sessionId: "s" }, ENGAGED, null],
      [{ type: "needsUser" }, ["running", "waitingLimit"], "waitingUser"],
      [{ type: "working" }, ["waitingUser", "waitingLimit"], "running"],
      [{ type: "rateLimited", until: 90, known: false }, ENGAGED, "waitingLimit"],
      [{ type: "finish", report, now: 9 }, ENGAGED, "done"],
      [{ type: "fail", reason, now: 9 }, ["waiting", ...ENGAGED], "failed"],
      [{ type: "skip", reason: branchPending, now: 9 }, ["waiting", "running", "waitingUser", "waitingLimit"], "skipped"],
    ];
    for (const [ev, from, to] of cases) {
      for (const kind of ALL) {
        const runs = inState(kind);
        expect(runs[0].status.kind).toBe(kind);
        const next = apply(runs, ev);
        if (from.includes(kind)) {
          expect(next, `${ev.type} depuis ${kind}`).not.toBe(runs);
          expect(next[0].status.kind).toBe(to ?? kind);
        } else expect(next, `${ev.type} depuis ${kind}`).toBe(runs);
      }
    }
  });

  it("garde l'heure, la conversation, la raison et le compte rendu", () => {
    let runs = apply(inState("running"), { type: "launched", sessionId: "s1" });
    runs = apply(runs, { type: "rateLimited", until: 90, known: false });
    expect(runs[0].status).toEqual({ kind: "waitingLimit", until: 90, known: false });
    expect(apply(runs, { type: "finish", report, now: 9 })[0]).toMatchObject({ sessionId: "s1", startedAt: 2, endedAt: 9, report });
    expect(apply(runs, { type: "fail", reason: { code: "commitFailed", error: "hook" }, now: 9 })[0]).toMatchObject({
      endedAt: 9,
      status: { kind: "failed", reason: { code: "commitFailed", error: "hook" } },
    });
    expect(inState("skipped")[0]).toMatchObject({ endedAt: 3, status: { reason: branchPending } });
  });

  it("une seule à la fois, toutes tâches confondues ; une attente retient les suivantes", () => {
    const other = runsOf(task({ id: "t2" }));
    for (const kind of ENGAGED) {
      const runs = [...inState(kind), ...other];
      expect(nextRun(runs)).toBeNull();
      expect(reduceRuns(runs, other[0].id, { type: "start", now: 9 })).toBe(runs);
    }
    for (const kind of ["done", "failed", "skipped"] as const) {
      const runs = [...inState(kind), ...other];
      expect(nextRun(runs)).toBe(other[0]);
      expect(reduceRuns(runs, other[0].id, { type: "start", now: 9 })[1].status.kind).toBe("running");
    }
    const [first] = inState("waiting");
    expect(nextRun([first, ...other])).toBe(first);
    expect(nextRun([])).toBeNull();
  });

  it("tâche active : en attente ou engagée", () => {
    for (const kind of ALL) expect(isTaskActive(inState(kind), "t1")).toBe(kind === "waiting" || (ENGAGED as readonly string[]).includes(kind));
    expect(isTaskActive(inState("running"), "t2")).toBe(false);
  });

  it("app fermée : l'exécution engagée échoue, celles en attente restent", () => {
    for (const kind of ENGAGED) {
      const next = afterRestart([...inState(kind), ...inState("waiting")], 9);
      expect(next[0]).toMatchObject({ endedAt: 9, status: { kind: "failed", reason: { code: "appClosed" } } });
      expect(next[1].status.kind).toBe("waiting");
    }
    const ended = [...inState("done"), ...inState("skipped")];
    expect(afterRestart(ended, 9)).toBe(ended);
  });
});

describe("consigne de Nettoyer sur place", () => {
  const scope = { path: "C:\\P", exe: "C:\\Mes apps\\cm.exe", dataDirs: ["C:\\data\\P"], open: ["id-1", "id-2"], worktrees: ["C:\\P\\.claude\\worktrees\\w1"] };
  const t1 = task({ action: "cleanInPlace", prompt: "Vide les caches" });

  it("impose la Corbeille et ce qu'il faut épargner", () => {
    const p = cleanPrompt(t1, scope, false);
    expect(p).toMatch(/^Vide les caches\n/);
    // PowerShell n'attend l'app que si sa sortie est lue.
    expect(p).toContain('`"C:/Mes apps/cm.exe" trash "<chemin>"` avec l\'outil Bash');
    expect(p).toContain('`& "C:\\Mes apps\\cm.exe" trash "<chemin>" | Out-String`');
    expect(p).toContain("Jamais de suppression définitive");
    expect(p).toContain("ne supprime que de vieilles conversations");
    expect(p).toContain("Ne touche jamais au dossier `memory`");
    expect(p).toContain("aucun fichier suivi par git");
    expect(p).toContain("  - `id-1`\n  - `id-2`\n");
    expect(p).toContain("travail non commité (`git status`) ou des commits non fusionnés");
    expect(p).toContain("  - `C:\\P\\.claude\\worktrees\\w1`");
    expect(p).toContain("liste chaque élément mis à la Corbeille avec son chemin et sa taille");
    expect(p).toContain("Finis par un compte rendu");
  });

  it("macOS : une seule commande ; rien d'ouvert : la règle reste", () => {
    const p = cleanPrompt(t1, { ...scope, exe: "/Applications/CM.app/cm", dataDirs: [], open: [], worktrees: [] }, true);
    expect(p).toContain('`"/Applications/CM.app/cm" trash "<chemin>"`');
    expect(p).not.toContain("PowerShell");
    expect(p).toContain("Ne touche pas aux conversations ouvertes");
    expect(p).toContain("une conversation modifiée depuis, dont celle-ci");
  });
});

describe("règles de validité", () => {
  const vcs: Record<string, VcsKind> = { a: "git", p: "p4", n: "none" };
  const codes = (over: Partial<ScheduledTask>) => taskProblems(task(over), (k) => vcs[k] ?? null).map((p) => p.code);

  it("global seulement avec Rapport", () => {
    expect(globalAllowed("report")).toBe(true);
    expect(codes({ reportScope: "global" })).toEqual([]);
    for (const action of ["editCode", "cleanInPlace"] as const) {
      expect(globalAllowed(action)).toBe(false);
      expect(codes({ action, reportScope: "global" })).toEqual(["globalNeedsReport"]);
    }
  });

  it("Modifier le code et Nettoyer sur place : projets git seulement", () => {
    expect(codes({ projects: ["a", "p", "n", "inconnu"] })).toEqual([]);
    for (const action of ["editCode", "cleanInPlace"] as const) {
      expect(codes({ action })).toEqual([]);
      expect(actionAllowed(action, "p4")).toBe(false);
      expect(taskProblems(task({ action, projects: ["a", "p", "n", "inconnu"] }), (k) => vcs[k] ?? null)).toEqual([{ code: "needsGit", projects: ["p", "n", "inconnu"] }]);
    }
  });

  it("nom, consigne, projet et fréquence obligatoires", () => {
    expect(codes({ name: " ", prompt: "", projects: [] })).toEqual(["noName", "noPrompt", "noProject"]);
    for (const frequency of [daily(24), daily(9, 60), weekly([]), weekly([7]), monthly(0), monthly(32), daily(NaN)]) expect(codes({ frequency })).toEqual(["badFrequency"]);
    for (const frequency of [daily(0), weekly([0, 6]), monthly(31)]) expect(codes({ frequency })).toEqual([]);
  });
});

describe("comptes rendus", () => {
  const ended = (id: string, over: Partial<Run> = {}): Run => ({ ...runsOf(task())[0], id, status: { kind: "done" }, report: { text: "CR", warnings: [] }, ...over });
  const failed = (id: string, over: Partial<Run> = {}): Run => ended(id, { status: { kind: "failed", reason: { code: "closed" } }, report: undefined, ...over });
  const waiting = (id: string): Run => ({ ...runsOf(task())[0], id });
  const ids = (runs: Run[]) => runs.map((r) => r.id);

  it("non lus : seulement les comptes rendus pas encore ouverts", () => {
    const runs = [ended("a"), ended("b"), failed("c"), waiting("d")];
    expect(unreadCount(runs)).toBe(2);
    const next = markRead(runs, "a");
    expect(unreadCount(next)).toBe(1);
    expect(next[0].read).toBe(true);
    expect(markRead(next, "a")).toBe(next);
    expect(markRead(next, "c")).toBe(next);
    expect(markRead(next, "absent")).toBe(next);
  });

  it("filtres : par tâche et par projet, du plus récent au plus ancien", () => {
    const runs = [ended("a"), ended("b", { taskId: "t2" }), ended("c", { projects: ["a", "b"] }), failed("d", { projects: ["b"] })];
    expect(ids(filterRuns(runs, { taskId: null, project: null }))).toEqual(["d", "c", "b", "a"]);
    expect(ids(filterRuns(runs, { taskId: "t1", project: null }))).toEqual(["d", "c", "a"]);
    expect(ids(filterRuns(runs, { taskId: null, project: "b" }))).toEqual(["d", "c"]);
    expect(ids(filterRuns(runs, { taskId: "t2", project: "b" }))).toEqual([]);
    expect(ids(runs)).toEqual(["a", "b", "c", "d"]);
  });

  it("conversation supprimée : plus rien à reprendre, le compte rendu reste", () => {
    const run = ended("a", { sessionId: "s1" });
    expect(conversationOf(run, (id) => id === "s1")).toBe("s1");
    expect(conversationOf(run, () => false)).toBeNull();
    expect(conversationOf(failed("b"), () => true)).toBeNull();
    expect(filterRuns([run], { taskId: null, project: null })[0].report!.text).toBe("CR");
  });

  it("supprimer : jamais une exécution qui attend ou tourne", () => {
    const runs = [ended("a"), failed("b"), waiting("c")];
    expect(ids(removeRun(runs, "a"))).toEqual(["b", "c"]);
    expect(ids(removeRun(runs, "b"))).toEqual(["a", "c"]);
    expect(removeRun(runs, "c")).toBe(runs);
    const running = reduceRuns(runs, "c", { type: "start", now: 1 });
    expect(removeRun(running, "c")).toBe(running);
  });

  const worktree = { name: "w", repo: "C:/a", path: "C:/a/w", cwd: "C:/a/w", branch: "worktree-w", base: "abc", baseBranch: "main" };

  it("worktree encore là : ni supprimé, ni effacé par la limite ; retiré, « Discuter » est désactivé", () => {
    const old = [ended("pending", { worktree: { ...worktree, state: "pending" } }), failed("open", { worktree: { ...worktree, state: "open" } }), ended("treated", { sessionId: "s", worktree: { ...worktree, state: "treated" } })];
    expect(removeRun(old, "pending")).toBe(old);
    expect(removeRun(old, "open")).toBe(old);
    expect(ids(removeRun(old, "treated"))).toEqual(["pending", "open"]);
    const next = ids(pruneRuns([...old, ...Array.from({ length: 200 }, (_, i) => ended(`cr${i}`)), ...Array.from({ length: 200 }, (_, i) => failed(`ko${i}`))]));
    expect(next).toHaveLength(2 + 200 + 200);
    expect(next.slice(0, 3)).toEqual(["pending", "open", "cr0"]);
    expect(conversationOf(old[2], () => true)).toBeNull();
  });

  it("garde les 200 derniers comptes rendus, sans que des échecs en effacent", () => {
    const reports = Array.from({ length: 200 }, (_, i) => ended(`cr${i}`));
    const failures = Array.from({ length: 201 }, (_, i) => failed(`ko${i}`));
    const full = [waiting("attend"), ...reports];
    expect(pruneRuns(full)).toBe(full);
    const next = ids(pruneRuns([...full, ended("dernier"), ...failures]));
    expect(next).toHaveLength(1 + 200 + 200);
    expect(next).toContain("attend");
    expect(next).toContain("dernier");
    expect(next).not.toContain("cr0");
    expect(next).not.toContain("ko0");
  });
});

describe("modèles de tâches", () => {
  it("action et compte rendu de chaque modèle", () => {
    expect(TEMPLATES.map((m) => [m.id, m.action, m.reportScope])).toEqual([
      ["unusedCode", "editCode", "perProject"],
      ["unusedFiles", "editCode", "perProject"],
      ["cleanData", "cleanInPlace", "perProject"],
      ["weekSummary", "report", "global"],
    ]);
  });

  it.each([
    ["fr", FR],
    ["en", EN],
  ])("il ne reste qu'à cocher un projet (%s)", (_, texts) => {
    for (const { action, reportScope, frequency, name, prompt } of TEMPLATES) {
      const filled = task({ action, reportScope, frequency, name: texts[name], prompt: texts[prompt], projects: [] });
      expect(taskProblems(filled, () => "git")).toEqual([{ code: "noProject" }]);
    }
  });
});
