import { describe, expect, it } from "vitest";
import { neighbourTab, tabShortcut } from "../tabShortcuts";
import { shownOrder, type TabGroup } from "../tabGroups";

const press = (combo: string, mac = false) => {
  const parts = combo.split("+");
  return tabShortcut(
    {
      key: parts[parts.length - 1],
      ctrlKey: parts.includes("Ctrl"),
      metaKey: parts.includes("Cmd"),
      altKey: parts.includes("Alt"),
      shiftKey: parts.includes("Shift"),
    },
    mac,
  );
};

describe("tabShortcut", () => {
  it("reconnaît les raccourcis sous Windows", () => {
    expect(press("Ctrl+Tab")).toBe("next");
    expect(press("Ctrl+Shift+Tab")).toBe("previous");
    expect(press("Ctrl+Shift+W")).toBe("close");
    expect(press("Ctrl+Shift+N")).toBe("new");
    // Verr. Maj : la lettre arrive en minuscule.
    expect(press("Ctrl+Shift+w")).toBe("close");
  });

  it("laisse les autres touches au terminal", () => {
    for (const combo of ["Ctrl+w", "Ctrl+n", "Tab", "Shift+Tab", "Shift+W", "Ctrl+Alt+Tab", "Ctrl+Alt+Shift+N", "Cmd+Shift+W"]) expect(press(combo)).toBeNull();
  });

  it("prend ⌘ sur Mac, sauf pour Tab", () => {
    expect(press("Cmd+Shift+w", true)).toBe("close");
    expect(press("Cmd+Shift+n", true)).toBe("new");
    expect(press("Ctrl+Tab", true)).toBe("next");
    expect(press("Ctrl+Shift+Tab", true)).toBe("previous");
    for (const combo of ["Cmd+Tab", "Cmd+w", "Cmd+n", "Ctrl+Shift+W"]) expect(press(combo, true)).toBeNull();
  });
});

describe("neighbourTab", () => {
  it("parcourt les onglets en boucle, vue principale comprise", () => {
    expect(neighbourTab(["a", "b"], null, 1)).toBe("a");
    expect(neighbourTab(["a", "b"], "a", 1)).toBe("b");
    expect(neighbourTab(["a", "b"], "b", 1)).toBeNull();
    expect(neighbourTab(["a", "b"], null, -1)).toBe("b");
    expect(neighbourTab(["a", "b"], "a", -1)).toBeNull();
  });

  it("reste sur la vue principale sans onglet", () => {
    expect(neighbourTab([], null, 1)).toBeNull();
    expect(neighbourTab([], null, -1)).toBeNull();
  });

  it("suit l'ordre affiché quand les onglets sont regroupés", () => {
    const g = (key: string): TabGroup => ({ key, kind: "project", name: key, color: null });
    const ids = shownOrder([{ id: "1", group: g("a") }, { id: "2", group: g("b") }, { id: "3", group: g("a") }]).map((x) => x.id);
    expect(neighbourTab(ids, "1", 1)).toBe("3");
    expect(neighbourTab(ids, "3", 1)).toBe("2");
  });
});
