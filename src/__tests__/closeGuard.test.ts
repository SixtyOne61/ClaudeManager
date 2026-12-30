// Fermeture de l'app (src/closeGuard.ts) : confirmation demandée seulement si quelque chose serait perdu.
import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ close: async () => {}, reviews: 0, confirm: vi.fn(async (_text: string) => false), quit: vi.fn(async () => {}) }));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async (_event: string, f: () => Promise<void>) => {
    h.close = f;
    return () => {};
  },
}));
vi.mock("../activity", () => ({ getActivities: () => new Map([["s", {}]]), interruptionWarning: () => null }));
vi.mock("../confirm", () => ({ confirmWarning: h.confirm }));
vi.mock("../drafts", () => ({ flushBeforeExit: async () => {} }));
vi.mock("../openTabs", () => ({ noteTabsReleased: () => {} }));
vi.mock("../pty", () => ({ ptyApi: { quit: h.quit } }));
vi.mock("../handoff", () => ({ handoffsInReview: () => h.reviews }));

import { startCloseGuard } from "../closeGuard";
import { t } from "../i18n";

beforeEach(() => {
  vi.clearAllMocks();
  startCloseGuard();
});

it("rien à perdre : l'app se ferme sans question", async () => {
  h.reviews = 0;
  await h.close();
  expect(h.confirm).not.toHaveBeenCalled();
  expect(h.quit).toHaveBeenCalled();
});

it("résumé de passation en relecture : confirmation, et refus respecté", async () => {
  h.reviews = 1;
  await h.close();
  expect(h.confirm.mock.calls[0][0]).toBe(t("app.quit.handoffReview", { count: 1 }));
  expect(h.quit).not.toHaveBeenCalled();
});
