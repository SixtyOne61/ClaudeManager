import { describe, expect, it } from "vitest";
import type { Config } from "../api";
import { archiveTrashDays, clampArchiveTrashDays } from "../archivePurge";

const cfg = (c: Partial<Config>) => c as Config;

describe("archiveTrashDays", () => {
  it("lit le nombre de jours réglé", () => {
    expect(archiveTrashDays(cfg({ archiveAutoTrash: true, archiveTrashDays: 15 }))).toBe(15);
  });

  it("est coupé par le réglage ou sans configuration", () => {
    expect(archiveTrashDays(cfg({ archiveAutoTrash: false, archiveTrashDays: 3 }))).toBeNull();
    expect(archiveTrashDays(null)).toBeNull();
  });

  it("borne le nombre de jours", () => {
    expect(archiveTrashDays(cfg({ archiveAutoTrash: true, archiveTrashDays: 0 }))).toBe(1);
    expect(clampArchiveTrashDays(99999)).toBe(3650);
    expect(clampArchiveTrashDays(7.4)).toBe(7);
  });
});
