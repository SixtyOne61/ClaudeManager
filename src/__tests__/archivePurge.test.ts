import { describe, expect, it } from "vitest";
import type { Config } from "../api";
import { archiveTrashDays, clampArchiveTrashDays } from "../archivePurge";

const cfg = (c: Partial<Config>) => c as Config;

describe("archiveTrashDays", () => {
  it("vaut 15 jours par défaut", () => {
    expect(archiveTrashDays(cfg({}))).toBe(15);
  });

  it("est coupé par le réglage ou sans configuration", () => {
    expect(archiveTrashDays(cfg({ archiveAutoTrash: false, archiveTrashDays: 3 }))).toBeNull();
    expect(archiveTrashDays(null)).toBeNull();
  });

  it("borne le nombre de jours", () => {
    expect(archiveTrashDays(cfg({ archiveTrashDays: 0 }))).toBe(1);
    expect(clampArchiveTrashDays(99999)).toBe(3650);
    expect(clampArchiveTrashDays(7.4)).toBe(7);
  });
});
