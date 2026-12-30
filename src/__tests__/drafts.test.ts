// Brouillons de la zone de saisie (src/drafts.ts) : enregistrement différé, relecture,
// effacement après envoi, envoi refusé, modification d'un message.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const disk = vi.hoisted(() => new Map<string, { text: string; paths: string[] }>());
const api = vi.hoisted(() => ({ draftRead: vi.fn(), draftWrite: vi.fn() }));
vi.mock("../api", () => ({ api }));

import { draftOf, emptyInput, endEditing, flushBeforeExit, flushDrafts, loadDraft, restoreDraft, saveDraft, SAVE_DELAY_MS, sendInput, startEditing, type InputContent } from "../drafts";

type File = { path: string };
const input = (text: string, ...paths: string[]): InputContent<File> => ({ text, attachments: paths.map((path) => ({ path })), aside: null });

let n = 0;
let id = "";
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  disk.clear();
  id = `s${++n}`;
  api.draftRead.mockImplementation(async (s: string) => (disk.has(s) ? { ...disk.get(s)!, missing: [] } : null));
  api.draftWrite.mockImplementation(async (s: string, d: { text: string; paths: string[] }) => void (d.text || d.paths.length ? disk.set(s, d) : disk.delete(s)));
});
afterEach(() => vi.useRealTimers());

describe("enregistrement", () => {
  it("écrit une fois peu après la frappe, et se relit", async () => {
    saveDraft(id, { text: "b", paths: [] });
    saveDraft(id, { text: "bonjour", paths: ["C:\\a.png"] });
    expect(api.draftWrite).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(api.draftWrite).toHaveBeenCalledTimes(1);
    expect(await loadDraft(id)).toEqual({ text: "bonjour", paths: ["C:\\a.png"], missing: [] });
  });

  it("onglet rouvert avant l'écriture : elle est faite d'abord", async () => {
    saveDraft(id, { text: "vite", paths: [] });
    expect((await loadDraft(id))?.text).toBe("vite");
  });

  it("flushDrafts écrit tout sans attendre le délai", async () => {
    saveDraft(id, { text: "un", paths: [] });
    saveDraft(`${id}-b`, { text: "deux", paths: [] });
    await flushDrafts();
    expect([disk.get(id)?.text, disk.get(`${id}-b`)?.text]).toEqual(["un", "deux"]);
  });

  it("fermeture : écrit ce qui attend, sans rester bloqué si le disque ne répond pas", async () => {
    saveDraft(id, { text: "un", paths: [] });
    await flushBeforeExit();
    expect(disk.get(id)?.text).toBe("un");

    let unblock = () => {};
    api.draftWrite.mockImplementationOnce(() => new Promise<void>((r) => (unblock = r)));
    saveDraft(id, { text: "deux", paths: [] });
    let done = false;
    void flushBeforeExit().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toBe(true);
    unblock();
  });

  it("zone vidée : effacé tout de suite, sans écriture en attente", async () => {
    disk.set(id, { text: "ancien", paths: [] });
    await loadDraft(id);
    saveDraft(id, { text: "ancien !", paths: [] });
    saveDraft(id, { text: "", paths: [] });
    await vi.advanceTimersByTimeAsync(0);
    expect(disk.has(id)).toBe(false);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
    expect(api.draftWrite).toHaveBeenCalledTimes(1);
  });

  it("contenu inchangé depuis la lecture : pas d'écriture", async () => {
    disk.set(id, { text: "x", paths: [] });
    await loadDraft(id);
    saveDraft(id, { text: "x", paths: [] });
    await flushDrafts();
    expect(api.draftWrite).not.toHaveBeenCalled();
  });

  it("pièce jointe disparue : le brouillon est réécrit sans elle", async () => {
    api.draftRead.mockResolvedValue({ text: "x", paths: [], missing: ["C:\\a.png"] });
    const saved = await loadDraft(id);
    saveDraft(id, { text: saved!.text, paths: saved!.paths });
    await flushDrafts();
    expect(disk.get(id)).toEqual({ text: "x", paths: [] });
  });

  it("écriture ratée : le même contenu est réessayé", async () => {
    api.draftWrite.mockRejectedValueOnce(new Error("disque plein"));
    saveDraft(id, { text: "x", paths: [] });
    await flushDrafts();
    saveDraft(id, { text: "x", paths: [] });
    await flushDrafts();
    expect(disk.get(id)?.text).toBe("x");
  });
});

describe("contenu de la zone", () => {
  /** Zone de saisie réduite à son contenu, enregistré à chaque changement comme le composant. */
  function zone(start: InputContent<File>) {
    const z = {
      state: start,
      update: (f: (s: InputContent<File>) => InputContent<File>) => {
        z.state = f(z.state);
        saveDraft(id, draftOf(z.state));
      },
    };
    z.update((s) => s);
    return z;
  }

  it("envoi réussi : zone et brouillon effacés", async () => {
    const z = zone(input("bonjour", "C:\\a.png"));
    await flushDrafts();
    await sendInput(async () => {}, z.update, false);
    await flushDrafts();
    expect(z.state).toEqual(emptyInput());
    expect(disk.has(id)).toBe(false);
  });

  it("envoi refusé : l'erreur remonte, zone et brouillon gardés", async () => {
    const z = zone(input("bonjour"));
    await expect(sendInput(() => Promise.reject(new Error("terminal fermé")), z.update, false)).rejects.toThrow("terminal fermé");
    await flushDrafts();
    expect(z.state.text).toBe("bonjour");
    expect(disk.get(id)?.text).toBe("bonjour");
  });

  it("modification annulée : seul le brouillon d'avant est enregistré, et il revient", async () => {
    const z = zone(input("brouillon", "C:\\a.png"));
    z.update((s) => startEditing(s, input("message envoyé")));
    z.update((s) => ({ ...s, text: "message corrigé" }));
    await flushDrafts();
    expect(disk.get(id)).toEqual({ text: "brouillon", paths: ["C:\\a.png"] });
    z.update(endEditing);
    expect(z.state).toEqual(input("brouillon", "C:\\a.png"));
  });

  it("message modifié relancé : le brouillon d'avant revient aussi", async () => {
    const z = zone(input("brouillon"));
    z.update((s) => startEditing(s, input("message")));
    await sendInput(async () => {}, z.update, true);
    z.update(endEditing);
    await flushDrafts();
    expect(z.state).toEqual(input("brouillon"));
    expect(disk.get(id)?.text).toBe("brouillon");
  });

  it("modification commencée pendant un envoi : ce qui est parti ne revient pas", async () => {
    const z = zone(input("envoyé"));
    await sendInput(async () => z.update((s) => startEditing(s, input("autre"))), z.update, false);
    expect(z.state.text).toBe("autre");
    z.update(endEditing);
    expect(z.state).toEqual(emptyInput());
  });

  it("brouillon relu placé avant ce qui a été tapé entre-temps", () => {
    expect(restoreDraft(input("suite", "b"), input("début", "a"))).toEqual(input("début\nsuite", "a", "b"));
    expect(restoreDraft(input(""), input("début"))).toEqual(input("début"));
  });
});
