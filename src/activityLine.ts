// Indicateur d'activité de Claude Code lu dans la sortie du terminal intégré (bandeau
// d'activité, voir src/components/ActivityBanner.tsx).
//
// Claude Code affiche pendant un tour une ligne du genre :
//   ✻ Thinking… (12s · ↓ 1.2k tokens · esc to interrupt)
// Le symbole tourne (· ✢ ✳ ✶ ✻ ✽ *…), le verbe change (Thinking, Pondering, Crafting…), la
// parenthèse peut manquer ou ne contenir qu'une partie des éléments (pas de jetons au début,
// `↑` pendant l'envoi, durée en `1m 5s`). Ce n'est pas une interface stable : la lecture est
// tolérante et renvoie null quand rien n'est reconnu (le bandeau reste alors minimal).
//
// - plainText(data)            texte brut d'une sortie de terminal (séquences retirées)
// - parseActivityLine(text)    dernier indicateur trouvé dans `text` (brut ou non), ou null

export interface ActivityLine {
  /** Verbe affiché par Claude Code, sans les points de suspension (« Thinking »). */
  verb: string;
  /** Secondes écoulées depuis le début du tour, si affichées. */
  seconds: number | null;
  /** Jetons affichés (`↓` reçus, `↑` envoyés), si affichés. */
  tokens: { direction: "up" | "down"; count: number } | null;
  /** « esc to interrupt » présent. */
  interruptible: boolean;
}

/** Texte brut d'une sortie de terminal (séquences d'échappement retirées, déplacements → espace). */
export function plainText(data: string): string {
  return data
    .replace(/\x1b\[\d*C/g, " ")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[@-_]/g, "");
}

/**
 * Symbole de l'indicateur (facultatif), verbe suivi de points de suspension, puis parenthèse
 * facultative (éventuellement coupée en fin de sortie).
 */
const LINE_RE = /(?:([·✢✳✶✻✽✺✹✸✷*∗⏺●])\s*)?\b([A-Z][A-Za-z'-]{2,30})(?:…|\.\.\.)(?:[ \t]*\(([^()\r\n]*)\)?)?/g;
const SECONDS_RE = /(?:^|[\s(·])(?:(\d+)\s*h\s*)?(?:(\d+)\s*m\s*)?(\d+)\s*s\b/;
const TOKENS_RE = /([↑↓])\s*([\d][\d.,]*)\s*([kKmM])?\s*tokens?\b/;
const INTERRUPT_RE = /esc to interrupt/i;

/** Dernier indicateur d'activité de Claude Code dans `text`, ou null. */
export function parseActivityLine(text: string): ActivityLine | null {
  let found: ActivityLine | null = null;
  for (const m of plainText(text).matchAll(LINE_RE)) {
    const [, glyph, verb, inner] = m;
    const details = inner ?? "";
    const interruptible = INTERRUPT_RE.test(details);
    const seconds = parseSeconds(details);
    const tokens = parseTokens(details);
    // Sans symbole, il faut une parenthèse reconnaissable : sinon n'importe quel « Mot… »
    // d'un message affiché dans le terminal passerait pour l'indicateur.
    if (!glyph && !interruptible && seconds == null && !tokens) continue;
    found = { verb, seconds, tokens, interruptible };
  }
  return found;
}

function parseSeconds(details: string): number | null {
  const m = SECONDS_RE.exec(details);
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3]);
}

function parseTokens(details: string): ActivityLine["tokens"] {
  const m = TOKENS_RE.exec(details);
  if (!m) return null;
  const value = Number(m[2].replace(/,/g, ""));
  if (!Number.isFinite(value)) return null;
  const unit = m[3]?.toLowerCase();
  const count = Math.round(value * (unit === "k" ? 1_000 : unit === "m" ? 1_000_000 : 1));
  return { direction: m[1] === "↑" ? "up" : "down", count };
}
