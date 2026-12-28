import { describe, expect, it, vi } from "vitest";
import { createReadChoices, type ReadChoices } from "../readChoices";

function setup() {
  let shown: ReadChoices = new Map();
  const choose = createReadChoices((c) => (shown = c));
  return { choose, shown: () => [...shown] };
}
const ok = async () => {};
const fail = async () => {
  throw new Error("disque plein");
};

describe("createReadChoices", () => {
  it("montre le choix tout de suite, et enregistre l'un après l'autre", async () => {
    const { choose, shown } = setup();
    const log: string[] = [];
    let release = () => {};
    const first = new Promise<void>((r) => (release = r));
    void choose("a", "1", () => first.then(() => void log.push("coché")), vi.fn());
    const last = choose("a", null, async () => void log.push("décoché"), vi.fn());
    expect(shown()).toEqual([["a", null]]);
    release();
    await last;
    expect(log).toEqual(["coché", "décoché"]);
  });

  it("revient au dernier choix enregistré après un échec, et enregistre encore ensuite", async () => {
    const { choose, shown } = setup();
    const onError = vi.fn();
    await choose("a", "1", fail, onError);
    expect(shown()).toEqual([]);
    await choose("a", "1", ok, onError);
    await choose("a", null, fail, onError);
    expect(shown()).toEqual([["a", "1"]]);
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it("garde un autre clic fait avant l'échec", async () => {
    const { choose, shown } = setup();
    void choose("a", "1", fail, vi.fn());
    await choose("a", "2", ok, vi.fn());
    expect(shown()).toEqual([["a", "2"]]);
  });
});
