import { describe, expect, it } from "vitest";
import { loginStep, planLabel, stripAnsi } from "../account";

const ESC = "\x1b";
const URL = "https://claude.ai/oauth/authorize?code=true&client_id=abc&response_type=code&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&scope=user%3Ainference&state=xyz";

describe("loginStep", () => {
  it("rien au démarrage", () => {
    expect(loginStep("")).toEqual({ url: null, codePrompt: false, success: false });
  });

  it("lit le lien et l'invite de code d'une sortie colorée", () => {
    const out =
      `${ESC}[?25l${ESC}[2K${ESC}[1G${ESC}[33mBrowser didn't open? Use the URL below to sign in:${ESC}[39m\r\n\r\n` +
      `${ESC}[2m${URL}${ESC}[22m\r\n\r\n` +
      `Paste code here if prompted > ${ESC}[7m ${ESC}[27m`;
    expect(loginStep(out)).toEqual({ url: URL, codePrompt: true, success: false });
  });

  it("préfère le lien OSC 8", () => {
    const out = `${ESC}]8;;${URL}${ESC}\\Sign in${ESC}]8;;${ESC}\\\r\n`;
    expect(loginStep(out).url).toBe(URL);
  });

  it("attend la fin d'un lien coupé entre deux lectures", () => {
    expect(loginStep(`Use the URL below:\r\n${URL.slice(0, 40)}`).url).toBeNull();
    expect(loginStep(`Use the URL below:\r\n${URL}\r\n`).url).toBe(URL);
  });

  it("ignore un lien local de redirection", () => {
    expect(loginStep("Listening on http://localhost:54545/callback \r\n").url).toBeNull();
  });

  it("voit la réussite", () => {
    expect(loginStep(`${ESC}[32mLogin successful.${ESC}[39m\r\n`).success).toBe(true);
  });
});

describe("stripAnsi", () => {
  it("retire couleurs, curseur et titre", () => {
    expect(stripAnsi(`${ESC}]0;claude\x07${ESC}[1;31mA${ESC}[0m${ESC}[?25hB`)).toBe("AB");
  });
});

describe("planLabel", () => {
  const base = { loggedIn: true, authMethod: "claude.ai", apiProvider: null, email: null, orgName: null, subscriptionType: null };
  it("met l'offre en forme, sinon la méthode", () => {
    expect(planLabel({ ...base, subscriptionType: "max" })).toBe("Max");
    expect(planLabel(base)).toBe("claude.ai");
  });
});
