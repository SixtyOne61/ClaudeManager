import { describe, expect, it } from "vitest";
import type { Config, TurnCheckResult, TurnChecks } from "../api";
import { MAX_SENT_OUTPUT, editCheck, errorsToSend, parsePatterns, projectChecks, setProjectChecks } from "../checks";
import { checksProposal, dismissSuggestion, type Suggestion } from "../suggestions";
import { checksSummary } from "../components/ChecksBanner";

const result = (state: TurnCheckResult["state"], more: Partial<TurnCheckResult> = {}): TurnCheckResult => ({ command: "npm test", dir: "", state, code: null, output: "", ...more });
const turn = (state: TurnChecks["state"], ...results: TurnCheckResult[]): TurnChecks => ({ sessionId: "s", at: 1, state, results });

describe("état affiché", () => {
  it("un texte par état", () => {
    expect(checksSummary(turn("waiting", result("pending")))).toContain("en attente");
    expect(checksSummary(turn("running", result("passed"), result("running", { command: "npm run build" })))).toBe("Vérification 2 / 2 : npm run build");
    expect(checksSummary(turn("passed", result("passed")))).toBe("Vérification réussie");
    expect(checksSummary(turn("passed", result("passed"), result("passed")))).toBe("2 vérifications réussies");
    expect(checksSummary(turn("cancelled", result("cancelled")))).toBe("Vérifications interrompues");
    expect(checksSummary(turn("failed", result("failed"), result("passed")))).toBe("1 vérification en échec sur 2");
  });

  it("une commande impossible à lancer n'est pas un échec des tests", () => {
    const c = turn("failed", result("notRunnable", { code: 1, output: "Missing script" }), result("passed"));
    expect(checksSummary(c)).toBe("Commande de vérification impossible à lancer");
    expect(errorsToSend(c)).toBeNull();
  });
});

describe("texte envoyé à Claude", () => {
  it("commande, dossier, code de sortie et fin de la sortie des seuls échecs", () => {
    const text = errorsToSend(turn("failed", result("passed", { command: "npm run build" }), result("failed", { command: "cargo test", dir: "src-tauri", code: 101, output: "panicked at x\r\n" })))!;
    expect(text).toContain("`cargo test` (dans `src-tauri`) : code de sortie 101.");
    expect(text).toContain("panicked at x\n");
    expect(text).not.toContain("npm run build");
    expect(errorsToSend(turn("failed", result("timedOut")))).toContain("arrêtée après 10 minutes");
  });

  it("8 000 caractères de sortie au plus, en gardant la fin", () => {
    const output = "x".repeat(MAX_SENT_OUTPUT) + "FIN";
    const text = errorsToSend(turn("failed", result("failed", { code: 1, output }), result("failed", { code: 1, output })))!;
    expect(text.match(/x/g)!.length).toBeLessThanOrEqual(MAX_SENT_OUTPUT);
    expect(text.match(/FIN/g)).toHaveLength(2);
  });

  it("aucune séquence de terminal, et un bloc que la sortie ne peut pas fermer", () => {
    const text = errorsToSend(turn("failed", result("failed", { code: 1, output: "\x1b[31mrouge\x1b[0m\x1b[201~\x07 ```` fin" })))!;
    expect(text).toContain("rouge ```` fin");
    expect(/[\x00-\x08\x0b-\x1f]/.test(text)).toBe(false);
    expect(text).toContain("\n`````\nrouge");
  });
});

describe("réglage d'un projet", () => {
  it("coupé par défaut, enregistré sans toucher au reste", () => {
    const cfg = { projects: { p: { color: "#fff" } } } as unknown as Config;
    expect(projectChecks(cfg, "p")).toEqual({ enabled: false, items: [] });
    expect(setProjectChecks(cfg, "p", { enabled: true }).projects.p).toEqual({ color: "#fff", checks: { enabled: true, items: [] } });
  });

  it("changer la commande ou le dossier retire la validation, pas les motifs", () => {
    const c = { command: "npm test", dir: "", patterns: ["*.ts"], validated: true };
    expect(editCheck(c, { command: "npm run x" }).validated).toBe(false);
    expect(editCheck(c, { dir: "app" }).validated).toBe(false);
    expect(editCheck(c, { patterns: ["*.js"] }).validated).toBe(true);
    expect(editCheck(c, { patterns: [] }).validated).toBe(false);
    expect(editCheck({ ...c, command: " " }, { validated: true }).validated).toBe(false);
  });

  it("« Ignorer » la liste proposée vaut pour le projet, pas pour la conversation", () => {
    const item = { command: "npm test", dir: "", patterns: ["*.ts"], validated: false };
    const s: Suggestion = { rule: "checks", sessionId: "s", key: "checks", level: 1, since: null, data: { projectKey: "p", items: [item] } };
    expect(checksProposal(s)).toEqual({ projectKey: "p", items: [item] });
    const next = dismissSuggestion({ projects: {}, conversations: {} } as unknown as Config, s);
    expect(next.projects.p.checks).toEqual({ enabled: false, items: [], dismissed: true });
    expect(next.conversations).toEqual({});
    // Des commandes ajoutées ensuite dans les réglages gardent le refus.
    expect(setProjectChecks(next, "p", { items: [item] }).projects.p.checks?.dismissed).toBe(true);
  });

  it("motifs séparés par des virgules ou des espaces", () => {
    expect(parsePatterns("*.ts, *.tsx  src/**/*.rs,*.ts")).toEqual(["*.ts", "*.tsx", "src/**/*.rs"]);
  });
});
