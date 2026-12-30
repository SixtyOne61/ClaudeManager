// Rédaction du résumé de passation (src/handoff.ts) : tour fini ou interrompu dans le terminal.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Activity } from "../activity";

const act = vi.hoisted(() => ({ current: null as unknown, subs: new Set<(a: unknown) => void>() }));
const conv = vi.hoisted(() => ({ sendMessage: vi.fn(async () => {}), sendInterrupt: vi.fn(async () => {}) }));
const handoffSummary = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined), Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../conversation", () => conv);
vi.mock("../api", async (importOriginal) => {
  const m = await importOriginal<typeof import("../api")>();
  return { ...m, api: { ...m.api, handoffSummary } };
});
vi.mock("../activity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../activity")>()),
  getActivity: () => act.current,
  subscribeActivity: (_id: string, f: (a: unknown) => void) => {
    act.subs.add(f);
    return () => act.subs.delete(f);
  },
}));

import { acceptHandoff, cancelHandoff, handoffNeedsReview, handoffsInReview, isHandoffInReview, endHandoff, isHandoffRunning, requestSummary, waitForTurnEnd } from "../handoff";

function emit(state: Activity["state"], kind: Activity["kind"], event: string) {
  act.current = { sessionId: "s", state, kind, event, at: Date.now() };
  [...act.subs].forEach((f) => f(act.current));
}

const SUMMARY = { summary: "Résumé", firstMessage: "Suite" };

beforeEach(() => {
  vi.clearAllMocks();
  act.subs.clear();
  endHandoff("s");
  handoffSummary.mockResolvedValue(SUMMARY);
  emit("waiting", "turn", "Stop");
});

it.each([
  ["Stop", "done"],
  ["Interrupt", "interrupted"],
])("fin de tour %s : %s", async (event, expected) => {
  const end = waitForTurnEnd("s", new AbortController().signal);
  emit("running", "prompt", "UserPromptSubmit");
  emit("waiting", "turn", event);
  await expect(end).resolves.toBe(expected);
  expect(act.subs.size).toBe(0);
});

it("résumé rédigé jusqu'au bout : lu, et le hand off continue", async () => {
  const r = requestSummary("s", "C:/p", "consigne", "Parente");
  emit("running", "prompt", "UserPromptSubmit");
  emit("waiting", "turn", "Stop");
  await expect(r).resolves.toEqual({ kind: "ok", summary: SUMMARY });
  expect(isHandoffRunning("s")).toBe(true);
});

it("Échap dans le terminal pendant la rédaction : annulé, le texte partiel n'est pas lu", async () => {
  const r = requestSummary("s", "C:/p", "consigne", "Parente");
  emit("running", "prompt", "UserPromptSubmit");
  emit("waiting", "turn", "Interrupt");
  await expect(r).resolves.toEqual({ kind: "cancelled" });
  expect(handoffSummary).not.toHaveBeenCalled();
  // Déjà arrêté : pas de second Échap.
  expect(conv.sendInterrupt).not.toHaveBeenCalled();
  expect(isHandoffRunning("s")).toBe(false);
});

it("« Annuler » pendant la rédaction : annulé, et l'agent est arrêté", async () => {
  const r = requestSummary("s", "C:/p", "consigne", "Parente");
  emit("running", "prompt", "UserPromptSubmit");
  cancelHandoff("s");
  await expect(r).resolves.toEqual({ kind: "cancelled" });
  expect(conv.sendInterrupt).toHaveBeenCalledWith("s");
});

describe("relecture du résumé", () => {
  const FIRST = { summary: "Résumé", firstMessage: "Suite de « Résumé » :\n\n<handoff-summary>\nRésumé\n</handoff-summary>\n\n---\n\nHub" };

  /** Hand off arrêté sur la relecture (la promesse est dans un objet : renvoyée seule, elle serait attendue). */
  async function toReview() {
    handoffSummary.mockResolvedValue(FIRST);
    const r = requestSummary("s", "C:/p", "consigne", "Parente", () => true);
    emit("running", "prompt", "UserPromptSubmit");
    expect(handoffNeedsReview("s")).toBe(true);
    emit("waiting", "turn", "Stop");
    await vi.waitFor(() => expect(act.subs.size).toBe(1));
    return { r };
  }

  it("le texte modifié est celui envoyé, le texte de l'app est gardé", async () => {
    const { r } = await toReview();
    expect([isHandoffInReview("s"), handoffsInReview()]).toEqual([true, 1]);
    acceptHandoff("s", "  "); // vide : sans effet
    acceptHandoff("s", "Corrigé\n");
    await expect(r).resolves.toEqual({
      kind: "ok",
      summary: { summary: "Corrigé", firstMessage: "Suite de « Résumé » :\n\n<handoff-summary>\nCorrigé\n</handoff-summary>\n\n---\n\nHub" },
    });
    expect(isHandoffRunning("s")).toBe(true);
    expect([isHandoffInReview("s"), handoffsInReview()]).toEqual([false, 0]);
    expect(act.subs.size).toBe(0);
  });

  it("« Annuler » : annulé, sans interrompre l'agent", async () => {
    const { r } = await toReview();
    cancelHandoff("s");
    await expect(r).resolves.toEqual({ kind: "cancelled" });
    expect(conv.sendInterrupt).not.toHaveBeenCalled();
    expect(isHandoffRunning("s")).toBe(false);
  });

  it("parente au travail : la suite n'est pas créée ; terminal fermé : hand off arrêté", async () => {
    const { r } = await toReview();
    emit("running", "prompt", "UserPromptSubmit");
    acceptHandoff("s", "Corrigé");
    expect(act.subs.size).toBe(1);
    act.current = null;
    [...act.subs].forEach((f) => f(null));
    await expect(r).resolves.toMatchObject({ kind: "failed" });
    expect(isHandoffRunning("s")).toBe(false);
  });
});
