import { describe, expect, it } from "vitest";
import type { ConversationEntry } from "../conversation";
import { emptyDraft, formatAnswers, isAnswered, parseGrill, pendingRound } from "../grill";

const ROUND = [
  "Quelques questions avant de commencer.",
  "",
  "---",
  "",
  "❓ **Q1** - **Base de données** : SQLite ou fichier JSON ?",
  "Le volume reste faible.",
  "",
  "➡️ SQLite, pour les requêtes.",
  "",
  "---",
  "",
  "❓ **Q2 - Langue ?** Français seulement ?",
  "",
  "➡️ Oui, l'anglais viendra plus tard.",
  "",
  "Je commence dès que tu as répondu.",
].join("\n");

describe("parseGrill", () => {
  it("lit les questions au format du skill", () => {
    const r = parseGrill(ROUND)!;
    expect(r.intro).toBe("Quelques questions avant de commencer.");
    expect(r.questions.map((q) => q.n)).toEqual(["1", "2"]);
    expect(r.questions[0]).toEqual({
      n: "1",
      title: "Base de données",
      body: "SQLite ou fichier JSON ?\nLe volume reste faible.",
      recommendation: "SQLite, pour les requêtes.",
    });
    expect(r.questions[1].title).toBe("Langue ?");
    expect(r.questions[1].body).toBe("Français seulement ?");
    expect(r.questions[1].recommendation).toBe("Oui, l'anglais viendra plus tard.");
    expect(r.outro).toBe("Je commence dès que tu as répondu.");
  });
  it("question sans recommandation, numéro avec lettre", () => {
    const r = parseGrill("❓ **Q1b** - **Nom** : quel nom ?")!;
    expect(r.questions[0]).toMatchObject({ n: "1b", title: "Nom", body: "quel nom ?", recommendation: null });
  });
  it("ignore une question dans un bloc de code et un texte ordinaire", () => {
    expect(parseGrill("```\n❓ **Q1** - **Titre** : x\n```")).toBeNull();
    expect(parseGrill("Une réponse sans question.")).toBeNull();
    expect(parseGrill("❓ Pourquoi ?")).toBeNull();
  });
});

const user = (line: number, text: string): ConversationEntry => ({ kind: "user", line, uuid: `u${line}`, text, command: false });
const claude = (line: number, text: string): ConversationEntry => ({ kind: "assistant", line, uuid: `a${line}`, text });

describe("pendingRound", () => {
  it("série en attente tant que l'utilisateur n'a pas répondu", () => {
    const p = pendingRound([user(1, "Go"), claude(2, ROUND), claude(3, "Exploration terminée.")])!;
    expect(p.key).toBe("a2");
    expect(p.round.questions).toHaveLength(2);
  });
  it("plus rien après un message de l'utilisateur", () => {
    expect(pendingRound([claude(1, ROUND), user(2, "Q1 — Base : Oui")])).toBeNull();
  });
  it("réunit les séries arrivées en plusieurs fois ; une question reposée remplace l'ancienne", () => {
    const extra = "❓ **Q2** - **Langue** : et l'espagnol ?\n\n➡️ Non.\n\n---\n\n❓ **Q3** - **Tests** : Vitest ?\n\n➡️ Oui.";
    const p = pendingRound([user(1, "Go"), claude(2, ROUND), claude(3, extra)])!;
    expect(p.key).toBe("a2");
    expect(p.round.questions.map((q) => `${q.n}:${q.title}`)).toEqual(["1:Base de données", "2:Langue", "3:Tests"]);
  });
});

describe("réponses", () => {
  it("isAnswered", () => {
    expect(isAnswered(undefined)).toBe(false);
    expect(isAnswered({ choice: null, text: "x" })).toBe(false);
    expect(isAnswered({ choice: "yes", text: "" })).toBe(true);
    expect(isAnswered({ choice: "other", text: "  " })).toBe(false);
    expect(isAnswered({ choice: "other", text: "MySQL" })).toBe(true);
  });
  it("formatAnswers : une ligne par question, puis le commentaire", () => {
    const round = parseGrill(ROUND)!;
    const draft = {
      ...emptyDraft(),
      answers: { "1": { choice: "no" as const, text: "JSON\nsuffit" }, "2": { choice: "yes" as const, text: "" } },
      comment: " Merci ",
    };
    expect(formatAnswers(round, draft)).toBe("Q1 — Base de données : Non, JSON suffit\nQ2 — Langue ? : Oui\n\nMerci");
  });
});
