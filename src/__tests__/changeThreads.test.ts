// Fils de commentaire des Changements (src/changeThreads.ts) : place dans le diff, et envoi depuis
// la fenêtre principale.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewThread } from "../api";
import { parseUnified } from "../diff";

const bus = vi.hoisted(() => ({
  handlers: new Map<string, Set<(e: { payload: unknown }) => void>>(),
  sent: [] as [string, unknown][],
}));
const api = vi.hoisted(() => ({ changesThreadPrompt: vi.fn(async (_s: string, id: string) => `message ${id}`), changesThreadReplyRead: vi.fn(async () => true) }));
const loop = vi.hoisted(() => ({ active: false, end: Promise.resolve() }));
const conv = vi.hoisted(() => ({ sendMessage: vi.fn(async (_id: string, _text: string) => {}), sendInterrupt: vi.fn() }));
const pty = vi.hoisted(() => ({ isTerminalRunning: vi.fn(() => true), resumeInTerminal: vi.fn(async () => {}) }));
const act = vi.hoisted(() => ({ current: null as unknown, subs: new Set<(a: unknown) => void>() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined), Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({
  emit: async (name: string, payload: unknown) => void bus.sent.push([name, payload]),
  listen: async (name: string, f: (e: { payload: unknown }) => void) => {
    const set = bus.handlers.get(name) ?? new Set();
    bus.handlers.set(name, set.add(f));
    return () => set.delete(f);
  },
}));
vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), api }));
vi.mock("../modules/review/loop", () => ({ isLoopActive: () => loop.active, waitLoopEnd: () => loop.end }));
vi.mock("../conversation", () => conv);
vi.mock("../pty", () => pty);
vi.mock("../activity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../activity")>()),
  getActivity: () => act.current,
  subscribeActivity: (_id: string, f: (a: unknown) => void) => {
    act.subs.add(f);
    return () => act.subs.delete(f);
  },
}));

import { findShown, fullPath, placeThread, samePath, shownText, startThreadSender } from "../changeThreads";

const rows = parseUnified("@@ -1,3 +1,4 @@\n un\n-deux\n+DEUX\n+x\n trois\n@@ -20 +21,2 @@\n x\n+fin\n");
const thread = (over: Partial<ReviewThread>): ReviewThread => ({
  id: "c1",
  file: "C:/p/a.ts",
  lines: [2, 2],
  anchor: ["DEUX"],
  severity: null,
  status: "open",
  resolutionProposed: false,
  messages: [],
  pendingForAuthor: false,
  pendingForReviewer: false,
  ...over,
});

describe("place d'un fil", () => {
  it("texte d'une plage, seulement si toutes ses lignes sont affichées", () => {
    expect(shownText(rows, [1, 3])).toEqual(["un", "DEUX", "x"]);
    expect(shownText(rows, [4, 21])).toBeNull();
  });

  it("cherche le texte commenté, au plus proche et sans enjamber un trou", () => {
    expect(findShown(rows, ["x"], 19)).toBe(21);
    expect(findShown(rows, ["x"], 1)).toBe(3);
    expect(findShown(rows, ["trois", "x"], 4)).toBeNull();
    expect(findShown(rows, ["deux"], 2)).toBeNull();
  });

  it("tour passé : là où était le code, même si ses lignes ont bougé ou disparu depuis", () => {
    expect(placeThread(thread({ lines: [90, 91], anchor: ["DEUX", "x"], status: "obsolete" }), rows, false)).toBe(3);
    expect(placeThread(thread({ anchor: ["absent"] }), rows, false)).toBeNull();
  });

  it("état actuel : à défaut du texte, les lignes du fil s'il n'est pas obsolète", () => {
    expect(placeThread(thread({ anchor: ["absent"] }), rows, true)).toBe(2);
    expect(placeThread(thread({ anchor: ["absent"], status: "obsolete" }), rows, true)).toBeNull();
    expect(placeThread(thread({ lines: [50, 50], anchor: ["absent"] }), rows, true)).toBeNull();
  });

  it("chemins", () => {
    expect(fullPath("C:\\p\\", "src/a.ts")).toBe("C:/p/src/a.ts");
    expect(fullPath("C:/p", "D:/w/a.ts")).toBe("D:/w/a.ts");
    expect(samePath("c:/P/a.ts", "C:/p/a.ts")).toBe(true);
    expect(samePath("/p/A.ts", "/p/a.ts")).toBe(false);
  });
});

describe("envoi depuis la fenêtre principale", () => {
  const activity = (state: string, kind: string) => {
    act.current = { sessionId: "s", state, kind, event: "x", at: Date.now() };
    [...act.subs].forEach((f) => f(act.current));
  };
  const flush = () => new Promise((r) => setTimeout(r, 5));
  const send = (threadId: string) => bus.handlers.get("changes-thread-send")!.forEach((f) => f({ payload: { sessionId: "s", cwd: "C:/p", threadId } }));
  const queue = () => (bus.sent.filter(([name]) => name === "changes-queues").pop()![1] as Record<string, { current: { threadId: string } | null; waiting: unknown[] }>).s;

  beforeEach(() => {
    vi.clearAllMocks();
    bus.sent.length = 0;
    bus.handlers.clear();
    loop.active = false;
    loop.end = Promise.resolve();
    activity("waiting", "turn");
  });

  it("un à la fois, et pas avant la réponse à une permission", async () => {
    const stop = startThreadSender();
    activity("waiting", "permission");
    send("c1");
    send("c2");
    await flush();
    expect(conv.sendMessage).not.toHaveBeenCalled();
    activity("running", "tool");
    activity("waiting", "turn");
    await flush();
    expect(conv.sendMessage.mock.calls).toEqual([["s", "message c1"]]);
    expect(queue()).toMatchObject({ current: { threadId: "c1" }, waiting: [{ threadId: "c2" }] });
    for (const id of ["c1", "c2"]) {
      activity("running", "prompt");
      activity("waiting", "turn");
      await flush();
      expect(api.changesThreadReplyRead).toHaveBeenLastCalledWith("s", id, "C:/p", `message ${id}`);
    }
    expect(conv.sendMessage).toHaveBeenCalledTimes(2);
    expect(queue()).toBeUndefined();
    stop();
  });

  /** Démarre une boucle de review ; renvoie de quoi la finir. */
  const startLoop = () => {
    let done = () => {};
    loop.active = true;
    loop.end = new Promise((r) => (done = r));
    return () => {
      loop.active = false;
      done();
    };
  };

  it("boucle démarrée pendant le tour qu'attend le commentaire : rien avant sa fin", async () => {
    const stop = startThreadSender();
    activity("running", "tool");
    send("c1");
    await flush();
    const end = startLoop();
    activity("waiting", "turn");
    await flush();
    expect(conv.sendMessage).not.toHaveBeenCalled();
    expect(queue()).toMatchObject({ current: null, waiting: [{ threadId: "c1" }] });
    // Le verrou n'est pas gardé pendant la boucle.
    let free = false;
    await navigator.locks.request("author-s", { ifAvailable: true }, (lock) => void (free = lock !== null));
    expect(free).toBe(true);
    // Tours de l'auteur dans la boucle.
    activity("running", "prompt");
    activity("waiting", "turn");
    await flush();
    expect(conv.sendMessage).not.toHaveBeenCalled();
    end();
    await flush();
    expect(conv.sendMessage.mock.calls).toEqual([["s", "message c1"]]);
    activity("running", "prompt");
    activity("waiting", "turn");
    await flush();
    expect(queue()).toBeUndefined();
    stop();
  });

  it("boucle démarrée pendant la relance du terminal : rien avant sa fin", async () => {
    pty.isTerminalRunning.mockReturnValueOnce(false);
    const stop = startThreadSender();
    act.current = null;
    send("c1");
    await flush();
    const end = startLoop();
    activity("waiting", "start");
    await new Promise((r) => setTimeout(r, 1000));
    expect(conv.sendMessage).not.toHaveBeenCalled();
    expect(queue()).toMatchObject({ current: null, waiting: [{ threadId: "c1" }] });
    end();
    await flush();
    expect(conv.sendMessage).toHaveBeenCalledTimes(1);
    activity("running", "prompt");
    activity("waiting", "turn");
    await flush();
    stop();
  });

  it("attend la fin de la boucle d'une review", async () => {
    const end = startLoop();
    const stop = startThreadSender();
    send("c1");
    await flush();
    expect(conv.sendMessage).not.toHaveBeenCalled();
    expect(queue()).toMatchObject({ current: null, waiting: [{ threadId: "c1" }] });
    end();
    await flush();
    expect(conv.sendMessage).toHaveBeenCalledTimes(1);
    activity("running", "prompt");
    activity("waiting", "turn");
    await flush();
    stop();
  });

  it("conversation fermée ou en veille : elle est relancée", async () => {
    pty.isTerminalRunning.mockReturnValueOnce(false);
    const stop = startThreadSender();
    act.current = null;
    send("c1");
    await flush();
    expect(pty.resumeInTerminal).toHaveBeenCalledWith("s", "C:/p", 120, 40, true);
    activity("waiting", "start");
    await vi.waitFor(() => expect(conv.sendMessage).toHaveBeenCalledWith("s", "message c1"), 3000);
    activity("running", "prompt");
    activity("waiting", "turn");
    await flush();
    stop();
  });
});
