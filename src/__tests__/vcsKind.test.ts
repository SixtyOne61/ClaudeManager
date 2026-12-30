// Gestionnaire de versions d'un dossier : un délai dépassé n'est jamais retenu comme « aucun ».

import { afterEach, beforeEach, expect, it, vi } from "vitest";

const vcsDetect = vi.hoisted(() => vi.fn());
vi.mock("../api", async (original) => ({ ...(await original<typeof import("../api")>()), api: { vcsDetect } }));

import { detectVcsKind, watchVcsKind } from "../changes";

const TIMEOUT = '{"uiError":"vcs.timedOut","params":{}}';

beforeEach(() => {
  vi.useFakeTimers();
  vcsDetect.mockReset();
});
afterEach(() => void vi.useRealTimers());

it("rejet puis succès : réessaie tant qu'il est suivi, sans rien retenir de l'échec", async () => {
  vcsDetect.mockRejectedValueOnce(TIMEOUT).mockRejectedValueOnce(TIMEOUT).mockResolvedValue({ kind: "p4" });
  const onKnown = vi.fn();
  const stop = watchVcsKind("C:/a", onKnown);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(vcsDetect).toHaveBeenCalledTimes(2);
  expect(onKnown).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(vcsDetect).toHaveBeenCalledTimes(3);
  expect(onKnown).toHaveBeenCalledTimes(1);
  expect(await detectVcsKind("C:/a")).toBe("p4");
  stop();
});

it("arrêté : plus de nouvelle tentative", async () => {
  vcsDetect.mockRejectedValue(TIMEOUT);
  const stop = watchVcsKind("C:/b", vi.fn());
  await vi.advanceTimersByTimeAsync(1);
  stop();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(vcsDetect).toHaveBeenCalledTimes(1);
});

it("échec : rejeté si le dossier est inconnu, sinon la dernière vraie réponse", async () => {
  vcsDetect.mockRejectedValueOnce(TIMEOUT).mockResolvedValueOnce({ kind: "git" }).mockRejectedValueOnce(TIMEOUT);
  await expect(detectVcsKind("C:/c")).rejects.toBe(TIMEOUT);
  expect(await detectVcsKind("C:/c")).toBe("git");
  expect(await detectVcsKind("C:/c")).toBe("git");
});
