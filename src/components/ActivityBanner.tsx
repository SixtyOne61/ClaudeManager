// Bandeau d'activité au-dessus de la zone de saisie, pendant que la conversation est *en cours*
// (voir GLOSSARY.md, « État ») : le `.jsonl` n'est écrit qu'à la fin de chaque bloc, alors que
// le terminal intégré affiche déjà l'indicateur de Claude Code (« ✻ Thinking… (12s · ↓ 1.2k
// tokens · esc to interrupt) »). Il est lu dans la sortie du terminal (src/activityLine.ts).
//
// - Indicateur reconnu : « Claude réfléchit… », durée et jetons qu'il affiche (la durée
//   continue d'avancer entre deux lectures : Claude Code ne redessine parfois que ce qui change).
// - Indicateur non reconnu : « Claude travaille… » et la durée comptée par l'app depuis
//   l'affichage du bandeau.
//
// Le composant n'est monté que pendant l'état *en cours* : hors de cet état, rien n'observe la
// sortie du terminal. L'affichage est recalculé au plus 4 fois par seconde.

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { watchPtyOutput } from "../pty";
import { parseActivityLine, type ActivityLine } from "../activityLine";
import { locale, t } from "../i18n";

/** Intervalle entre deux mises à jour du bandeau (4 par seconde au plus). */
const TICK_MS = 250;
/** Sortie gardée pour la lecture (l'indicateur est en bas de l'écran, redessiné souvent). */
const BUFFER_CHARS = 4000;

interface Shown {
  line: ActivityLine | null;
  seconds: number;
}

function duration(s: number): string {
  if (s < 60) return t("conversation.activity.seconds", { seconds: s });
  const minutes = Math.floor(s / 60);
  return t("conversation.activity.minutes", { minutes, seconds: String(s % 60).padStart(2, "0") });
}

function tokenCount(n: number): string {
  if (n < 1_000) return String(n);
  if (n < 1_000_000) return `${(n / 1_000).toLocaleString(locale(), { maximumFractionDigits: n < 10_000 ? 1 : 0 })} k`;
  return `${(n / 1_000_000).toLocaleString(locale(), { maximumFractionDigits: 1 })} M`;
}

export function ActivityBanner({ sessionId }: { sessionId: string }) {
  const [shown, setShown] = useState<Shown>({ line: null, seconds: 0 });
  const startedAt = useRef(Date.now());

  useEffect(() => {
    startedAt.current = Date.now();
    let buffer = "";
    let dirty = false;
    /** Dernier indicateur reconnu et moment de sa lecture. */
    let last: { line: ActivityLine; at: number } | null = null;
    const stop = watchPtyOutput(sessionId, (data) => {
      buffer = (buffer + data).slice(-BUFFER_CHARS);
      dirty = true;
    });
    const tick = () => {
      const now = Date.now();
      if (dirty) {
        dirty = false;
        const line = parseActivityLine(buffer);
        if (line) {
          last = { line, at: now };
          buffer = "";
        }
      }
      const own = Math.floor((now - startedAt.current) / 1000);
      const seconds = last?.line.seconds != null ? last.line.seconds + Math.floor((now - last.at) / 1000) : own;
      const line = last?.line ?? null;
      // Pas de nouveau rendu si rien de visible n'a changé.
      setShown((prev) => (prev.line === line && prev.seconds === seconds ? prev : { line, seconds }));
    };
    const timer = setInterval(tick, TICK_MS);
    return () => {
      clearInterval(timer);
      stop();
    };
  }, [sessionId]);

  const { line, seconds } = shown;
  const parts = [duration(seconds)];
  if (line?.tokens) {
    const key = line.tokens.direction === "up" ? "conversation.activity.tokensUp" : "conversation.activity.tokensDown";
    parts.push(t(key, { tokens: tokenCount(line.tokens.count) }));
  }
  return (
    <div
      className="conv-activity"
      role="status"
      title={line ? t("conversation.activity.titleFromTerminal", { verb: line.verb }) : t("conversation.activity.titleApp")}
    >
      <Loader2 size={13} className="spin" />
      <span className="conv-activity-label">{t(line ? "conversation.activity.thinking" : "conversation.activity.working")}</span>
      <span className="conv-activity-details">{parts.join(" · ")}</span>
    </div>
  );
}
