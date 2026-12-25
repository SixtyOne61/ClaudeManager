import { beforeEach, expect, it, vi } from "vitest";

const { write } = vi.hoisted(() => ({ write: vi.fn(async (_key: string, _data: string) => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../pty", () => ({ ptyApi: { write } }));

import { markInterrupted, sendInterrupt, sendMessage } from "../conversation";

const sent = () => write.mock.calls.map(([, data]) => data);
const CLEAR = Array(4).fill("\x15".repeat(10));
const paste = (s: string) => `\x1b[200~${s}\x1b[201~`;

beforeEach(() => write.mockClear());

it("envoie un message sans toucher à la zone de saisie", async () => {
  await sendMessage("a", "salut");
  expect(sent()).toEqual([paste("salut"), "\r"]);
});

it("vide la zone de saisie une seule fois après une interruption, par petits groupes", async () => {
  await sendInterrupt("a");
  await sendMessage("a", "un");
  await sendMessage("a", "deux");
  expect(sent()).toEqual(["\x1b", ...CLEAR, paste("un"), "\r", paste("deux"), "\r"]);
});

it("vide aussi avant une commande, et seulement dans la conversation interrompue", async () => {
  markInterrupted("a");
  await sendMessage("b", "autre");
  await sendMessage("a", "/model opus");
  expect(sent()).toEqual([paste("autre"), "\r", ...CLEAR, "/model opus", "\r"]);
});
