// Modifications de la config et enregistrements concurrents (src/configStore.ts), scans
// concurrents (rescan / invalidateScans, src/scanStore.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Config, ScanResult } from "../api";

const api = vi.hoisted(() => ({ saveConfig: vi.fn(), getConfig: vi.fn(), scan: vi.fn() }));
vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), api }));

import { getConfig, reloadConfig, resetConfigStore, setConfig, updateConfig } from "../configStore";
import { getScan, invalidateScans, rescan } from "../scanStore";

const cfg = (language: string | null, extra: Partial<Config> = {}) => ({ language, categories: [], projects: {}, ...extra }) as unknown as Config;

/** Promesse résolue à la main. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("updateConfig", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetConfigStore(cfg("fr"));
  });

  it("config relue : une modification faite pendant la lecture part de la nouvelle config", async () => {
    api.saveConfig.mockImplementation(async (_base: Config, c: Config) => c);
    const read = deferred<Config>();
    const reloaded = reloadConfig(() => read.promise);
    const change = updateConfig((c) => ({ ...c, language: "en" }));
    await flush();
    expect(api.saveConfig).not.toHaveBeenCalled();
    const real = cfg("fr", { categories: [{ id: "x", name: "X", color: "", projectKeys: [] }] });
    read.resolve(real);
    await Promise.all([reloaded, change]);
    expect(api.saveConfig).toHaveBeenCalledWith(real, { ...real, language: "en" });
  });

  it("applique chaque modification à la valeur courante", async () => {
    api.saveConfig.mockImplementation(async (_base: Config, c: Config) => c);
    const a = updateConfig((c) => ({ ...c, language: "en" }));
    const b = updateConfig((c) => ({ ...c, categories: [{ id: "x", name: "X", color: "", projectKeys: [] }] }));
    expect(getConfig()?.language).toBe("en");
    expect(getConfig()?.categories).toHaveLength(1);
    await Promise.all([a, b]);
    // Un seul enregistrement, avec les deux modifications.
    expect(api.saveConfig).toHaveBeenCalledTimes(1);
    expect(getConfig()?.language).toBe("en");
    expect(getConfig()?.categories).toHaveLength(1);
  });

  it("enregistre l'un après l'autre, sans revenir en arrière sur une réponse en retard", async () => {
    const first = deferred<Config>();
    api.saveConfig.mockReturnValueOnce(first.promise).mockImplementation(async (_base: Config, c: Config) => c);
    const a = updateConfig((c) => ({ ...c, language: "en" }));
    await flush();
    const b = updateConfig((c) => ({ ...c, categories: [{ id: "x", name: "X", color: "", projectKeys: [] }] }));
    // Le second attend le premier.
    expect(api.saveConfig).toHaveBeenCalledTimes(1);
    // Réponse du premier, sans la seconde modification : celle-ci reste affichée.
    first.resolve(cfg("en"));
    await a;
    expect(getConfig()?.categories).toHaveLength(1);
    await b;
    expect(api.saveConfig).toHaveBeenCalledTimes(2);
    expect(api.saveConfig.mock.calls[1][1].categories).toHaveLength(1);
    expect(getConfig()?.language).toBe("en");
  });

  it("rejoue les modifications en attente sur une config reçue du backend", async () => {
    const save = deferred<Config>();
    api.saveConfig.mockReturnValue(save.promise);
    const a = updateConfig((c) => ({ ...c, language: "en" }));
    setConfig(cfg("fr", { hubs: [] }));
    expect(getConfig()?.language).toBe("en");
    expect(getConfig()?.hubs).toEqual([]);
    save.resolve(cfg("en", { hubs: [] }));
    await a;
    setConfig(cfg("de"));
    expect(getConfig()?.language).toBe("de");
  });

  it("envoie la dernière config reçue du backend comme base", async () => {
    api.saveConfig.mockImplementation(async (_base: Config, c: Config) => c);
    setConfig(cfg("de"));
    await updateConfig((c) => ({ ...c, language: "en" }));
    expect(api.saveConfig.mock.calls[0][0].language).toBe("de");
    expect(api.saveConfig.mock.calls[0][1].language).toBe("en");
  });

  it("échec : l'appelant le reçoit et la config du backend est relue", async () => {
    api.saveConfig.mockRejectedValueOnce(new Error("disque plein")).mockImplementation(async (_base: Config, c: Config) => c);
    api.getConfig.mockResolvedValue(cfg("fr"));
    await expect(updateConfig((c) => ({ ...c, language: "en" }))).rejects.toThrow("disque plein");
    await flush();
    expect(getConfig()?.language).toBe("fr");
    // La file continue.
    await updateConfig((c) => ({ ...c, language: "de" }));
    expect(getConfig()?.language).toBe("de");
  });
});

describe("rescan", () => {
  const result = (key: string) => ({ projects: [{ key, sessions: [] }], terminal: "", claudeRoot: "", appDir: "" }) as unknown as ScanResult;

  it("n'applique pas la réponse d'un scan dépassé", async () => {
    const old = deferred<ScanResult>();
    const fresh = deferred<ScanResult>();
    api.scan.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    const a = rescan();
    const b = rescan();
    fresh.resolve(result("new"));
    await b;
    old.resolve(result("old"));
    await a;
    expect(getScan()?.projects[0].key).toBe("new");
  });

  it("invalidateScans écarte les scans en cours", async () => {
    const pending = deferred<ScanResult>();
    api.scan.mockReturnValueOnce(pending.promise);
    const before = getScan();
    const a = rescan();
    invalidateScans();
    pending.resolve(result("stale"));
    expect((await a).projects[0].key).toBe("stale");
    expect(getScan()).toBe(before);
  });
});
