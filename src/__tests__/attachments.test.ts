import { describe, expect, it } from "vitest";
import { composeMessage, isImagePath, mention, splitAttachments } from "../attachments";
import { baseName } from "../format";

describe("composeMessage", () => {
  it("mentions entre guillemets sur la première ligne, texte après", () => {
    expect(composeMessage("Regarde", ["C:\\a b\\x.png", "/tmp/y.ts"])).toBe('@"C:\\a b\\x.png" @"/tmp/y.ts"\nRegarde');
  });
  it("sans texte : espace final ; sans pièce jointe : texte seul", () => {
    expect(composeMessage("", ["/tmp/y.ts"])).toBe('@"/tmp/y.ts" ');
    expect(composeMessage("Bonjour", [])).toBe("Bonjour");
    expect(mention("/a")).toBe('@"/a"');
  });
});

describe("splitAttachments", () => {
  it("aller-retour avec composeMessage", () => {
    const paths = ["C:\\Users\\moi\\capture.png", "/home/moi/notes.md"];
    expect(splitAttachments(composeMessage("Regarde\nça", paths))).toEqual({ text: "Regarde\nça", paths });
  });
  it("ancien format : ligne de mentions à la fin, sans guillemets", () => {
    expect(splitAttachments("Regarde\n@C:\\x.png @\\\\serveur\\y.txt")).toEqual({ text: "Regarde", paths: ["C:\\x.png", "\\\\serveur\\y.txt"] });
  });
  it("laisse les mentions relatives et les lignes mêlées de texte", () => {
    const relative = "Lis @src/app.ts";
    expect(splitAttachments(relative)).toEqual({ text: relative, paths: [] });
    const mixed = 'Voir @"/tmp/a.png" svp';
    expect(splitAttachments(mixed)).toEqual({ text: mixed, paths: [] });
  });
});

describe("chemins", () => {
  it("baseName", () => {
    expect(baseName("C:\\a\\b.png")).toBe("b.png");
    expect(baseName("/a/b/")).toBe("b");
  });
  it("isImagePath", () => {
    expect(isImagePath("x.JPEG")).toBe(true);
    expect(isImagePath("x.svg")).toBe(true);
    expect(isImagePath("x.pdf")).toBe(false);
  });
});
