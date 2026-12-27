// Droits d'une conversation lancée par une tâche planifiée, gardés à la relance (src/pty.ts).
import { beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));

import { forgetNewSession, newSessionInTerminal, prepareNewSession } from "../pty";

beforeEach(() => invoke.mockResolvedValue({ key: "s1", cwd: "C:/a", running: true }));

it("redonne les droits à la relance, une fois le fichier apparu", async () => {
  prepareNewSession("s1", { name: "Semaine", permissionMode: "auto", disallowedTools: ["Edit"], addDirs: ["C:/Mes projets/b"] });
  await newSessionInTerminal("s1", "C:/a", 80, 24);
  forgetNewSession("s1");
  await newSessionInTerminal("s1", "C:/a", 80, 24);
  const rights = { permissionMode: "auto", disallowedTools: ["Edit"], addDirs: ["C:/Mes projets/b"] };
  expect(invoke.mock.calls[0][1]).toMatchObject({ name: "Semaine", ...rights });
  expect(invoke.mock.calls[1][1]).toMatchObject({ name: null, ...rights });
});
