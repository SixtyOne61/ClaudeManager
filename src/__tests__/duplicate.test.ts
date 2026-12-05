import { describe, expect, it } from "vitest";
import type { SessionInfo } from "../api";
import { arrangeCopies, type CopyInfo, type CopyTitleCache } from "../duplicate";

const s = (id: string, title = id, titleSource: SessionInfo["titleSource"] = "prompt") => ({ id, title, titleSource }) as SessionInfo;
const copy = (sourceId: string, sourceTitle = sourceId): CopyInfo => ({ sourceId, sourceTitle, title: `${sourceTitle} (copie)` });

describe("arrangeCopies", () => {
  it("sans copie : même liste", () => {
    const list = [s("a"), s("b")];
    expect(arrangeCopies(list, new Map(), new Map())).toBe(list);
    expect(arrangeCopies(list, new Map([["x", copy("a")]]), new Map())).toBe(list);
  });
  it("place la copie juste après l'originale et la titre « (copie) »", () => {
    const out = arrangeCopies([s("k", "b"), s("a"), s("b"), s("k2", "a")], new Map([["k", copy("b")], ["k2", copy("a")]]), new Map());
    expect(out.map((x) => x.id)).toEqual(["a", "k2", "b", "k"]);
    expect(out.find((x) => x.id === "k")!.title).toBe("b (copie)");
  });
  it("garde le titre que Claude Code donne à la copie", () => {
    const out = arrangeCopies([s("a"), s("k", "Autre sujet", "ai")], new Map([["k", copy("a")]]), new Map());
    expect(out[1].title).toBe("Autre sujet");
    const none = arrangeCopies([s("a"), s("k", "Session k", "none")], new Map([["k", copy("a")]]), new Map());
    expect(none[1].title).toBe("a (copie)");
  });
  it("originale absente : la copie reste à sa place", () => {
    const out = arrangeCopies([s("k"), s("b")], new Map([["k", copy("a")]]), new Map());
    expect(out.map((x) => x.id)).toEqual(["k", "b"]);
  });
  it("même objet retitré d'un appel à l'autre", () => {
    const cache: CopyTitleCache = new Map();
    const list = [s("a"), s("k", "a")];
    const copies = new Map([["k", copy("a")]]);
    const first = arrangeCopies(list, copies, cache);
    const second = arrangeCopies(list, copies, cache);
    expect(second[1]).toBe(first[1]);
  });
});
