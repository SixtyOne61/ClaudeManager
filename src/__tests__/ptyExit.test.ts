// Fin de `claude` reçue par un canal remplacé (src/pty.ts).
import { beforeEach, expect, it, vi } from "vitest";
import type { PtyMessage } from "../pty";

interface FakeChannel {
  onmessage: (m: PtyMessage) => void;
}

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    constructor(public onmessage: (m: PtyMessage) => void) {}
  },
}));

import { isTerminalRunning, killTerminal, resumeInTerminal, subscribePty } from "../pty";

const onData = vi.fn();
const onExit = vi.fn();
const exit: PtyMessage = { kind: "exit", code: 0 };

/** Lance (ou rattache) le terminal et renvoie le canal donné au backend. */
async function start(): Promise<FakeChannel> {
  await resumeInTerminal("s1", "C:/a", 80, 24);
  return invoke.mock.lastCall![1].onOutput;
}

beforeEach(async () => {
  vi.clearAllMocks();
  invoke.mockResolvedValue({ key: "s1", cwd: "C:/a", running: true });
  await subscribePty("s1", { onData, onExit });
});

it("prend en compte la fin reçue du canal actuel", async () => {
  const channel = await start();
  channel.onmessage(exit);
  expect(onExit).toHaveBeenCalledExactlyOnceWith(0);
  expect(isTerminalRunning("s1")).toBe(false);
});

it("ignore la fin de l'ancien terminal après un nouveau lancement", async () => {
  const old = await start();
  await killTerminal("s1");
  const current = await start();
  old.onmessage(exit);
  expect(onExit).not.toHaveBeenCalled();
  expect(isTerminalRunning("s1")).toBe(true);
  current.onmessage(exit);
  expect(onExit).toHaveBeenCalledTimes(1);
  expect(isTerminalRunning("s1")).toBe(false);
});

it("ignore la fin de l'ancien terminal pendant le nouveau lancement", async () => {
  const old = await start();
  await killTerminal("s1");
  const relaunch = start();
  old.onmessage(exit);
  await relaunch;
  expect(onExit).not.toHaveBeenCalled();
  expect(isTerminalRunning("s1")).toBe(true);
});

it("garde la sortie encore en route sur l'ancien canal après un rattachement", async () => {
  const old = await start();
  await start();
  old.onmessage({ kind: "data", data: "a" });
  expect(onData).toHaveBeenCalledWith("a");
});

it("garde le canal du terminal ouvert si un rattachement est refusé", async () => {
  const channel = await start();
  invoke.mockRejectedValueOnce(new Error("dossier absent"));
  await expect(start()).rejects.toThrow("dossier absent");
  channel.onmessage(exit);
  expect(onExit).toHaveBeenCalledTimes(1);
  expect(isTerminalRunning("s1")).toBe(false);
});
