import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Activity } from "../activity";

const { write, state } = vi.hoisted(() => ({
  write: vi.fn(async (_key: string, _data: string) => {}),
  state: { activity: null as Activity | null },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../pty", () => ({ ptyApi: { write } }));
vi.mock("../activity", async (importOriginal) => ({ ...(await importOriginal<typeof import("../activity")>()), getActivity: () => state.activity }));

import { sendMessage } from "../conversation";
import { boxOnScreen, PendingBoxError, registerScreen } from "../pendingBox";
import { SWITCH_MODEL_SCREEN } from "../__fixtures__/terminalScreens";

const RULE = "─".repeat(120);
const DASHES = "╌".repeat(120);
/** Écrans relevés avec Claude Code 2.1.358. */
const INPUT = [RULE, "❯ ", RULE, "  ⏸ manual mode on · ? for shortcuts"];
const PERMISSION = [
  "❯ 1. lance deux sous-agents",
  "● Agent(Run slow.js sequentially)",
  "  ⎿  Backgrounded agent (↓ to manage · ctrl+o to expand)",
  "",
  RULE,
  " Create file · from the general-purpose agent                       ctrl+x r to report unwanted prompt",
  " one.txt",
  DASHES,
  "  1 hello",
  DASHES,
  " Do you want to create one.txt?",
  " ❯ 1. Yes",
  "   2. Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)",
  "   3. No",
  "",
  " tab to amend · ctrl+x ctrl+k twice to stop background agents · esc to cancel",
];
const QUESTION = [RULE, "  Ask · Color", "", "  Which color do you prefer, red or blue?", "", "  ❯ 1. Red", "       Choose red.", "    2. Blue", "    3. Type something else", "", "  ↑/↓ to navigate · enter to select · esc to cancel"];
const TRUST = [RULE, " Trust this folder?", "", " ❯ No, exit", "   Yes, I trust this folder", "", " enter to confirm · esc to cancel"];

const activity = (over: Partial<Activity>): Activity => ({ sessionId: "s", state: "running", kind: "tool", event: "PostToolUse", at: 0, ...over });
const PENDING = activity({ state: "waiting", kind: "permission", event: "PermissionRequest" });

let screen: string[];
let off = () => {};
const onBox = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  state.activity = activity({});
  screen = INPUT;
  off = registerScreen("s", () => screen, onBox);
});
afterEach(() => off());

it("reconnaît une boîte ouverte", () => {
  for (const s of [PERMISSION, QUESTION, TRUST, SWITCH_MODEL_SCREEN]) expect(boxOnScreen(s)).toBe(true);
  // Curseur déplacé sur une autre option.
  expect(boxOnScreen(PERMISSION.map((l) => l.replace("❯ 1. Yes", "  1. Yes").replace("  3. No", "❯ 3. No")))).toBe(true);
});

it("ne prend pas une réponse, un brouillon ou le menu des commandes pour une boîte", () => {
  const list = ["● Do you want to proceed?", "  1. Yes, all of it", "  2. No", "", "✻ Sautéed for 3s · done 19:41", ""];
  const quoted = ["●  Do you want to proceed?", "   ❯ 1. Yes", "     2. No", "  Enter to confirm · Esc to cancel", ""];
  expect(boxOnScreen([...list, ...INPUT])).toBe(false);
  expect(boxOnScreen([...quoted, ...INPUT])).toBe(false);
  expect(boxOnScreen(["❯ 1. un message envoyé", ...INPUT])).toBe(false);
  expect(boxOnScreen([RULE, "❯ 1. corrige le menu", "  2. Yes, lance les tests", RULE, "  ⏸ manual mode on"])).toBe(false);
  expect(boxOnScreen([RULE, "❯ /model", RULE, "  ❯ /model      Switch model", "    /effort     Set the model's effort level"])).toBe(false);
  // Trait qui porte un nom, ancienne zone encadrée.
  expect(boxOnScreen([...quoted, `${"─".repeat(90)} ma session ──`, "❯ ", RULE])).toBe(false);
  expect(boxOnScreen([...quoted, `╭${"─".repeat(40)}╮`, `│ >${" ".repeat(38)}│`, `╰${"─".repeat(40)}╯`])).toBe(false);
  expect(boxOnScreen([])).toBe(false);
});

it("état « en cours » avec une boîte à l'écran : rien n'est envoyé, la boîte est montrée", async () => {
  screen = PERMISSION;
  await expect(sendMessage("s", "salut")).rejects.toBeInstanceOf(PendingBoxError);
  expect(write).not.toHaveBeenCalled();
  expect(onBox).toHaveBeenCalledTimes(1);
});

it("réponse avec une liste numérotée : le message part", async () => {
  screen = ["● Do you want to proceed?", "  ❯ 1. Yes", "    2. No", "", ...INPUT];
  await sendMessage("s", "1");
  expect(write).toHaveBeenLastCalledWith("s", "\r");
  expect(onBox).not.toHaveBeenCalled();
});

it("boîte ouverte pendant le collage : pas d'Entrée, et le texte collé est effacé avant l'envoi suivant", async () => {
  write.mockImplementationOnce(async () => void (screen = PERMISSION));
  await expect(sendMessage("s", "un")).rejects.toBeInstanceOf(PendingBoxError);
  expect(write.mock.calls.map(([, d]) => d)).toEqual(["\x1b[200~un\x1b[201~"]);
  screen = INPUT;
  write.mockClear();
  await sendMessage("s", "deux");
  expect(write.mock.calls[0][1]).toBe("\x15".repeat(10));
});

it("sans écran (conversation sans onglet) : l'état décide", async () => {
  off();
  state.activity = PENDING;
  await expect(sendMessage("s", "salut")).rejects.toBeInstanceOf(PendingBoxError);
  state.activity = activity({});
  await sendMessage("s", "salut");
  expect(write).toHaveBeenLastCalledWith("s", "\r");
});

it("écran pas encore dessiné : l'état décide ; permission déjà donnée : l'écran décide", async () => {
  state.activity = PENDING;
  screen = ["", ""];
  await expect(sendMessage("s", "salut")).rejects.toBeInstanceOf(PendingBoxError);
  screen = INPUT;
  await sendMessage("s", "salut");
  expect(write).toHaveBeenLastCalledWith("s", "\r");
});
