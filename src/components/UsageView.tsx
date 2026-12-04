// Vue « Usage » (bas de la barre latérale, à côté des limites) : jetons consommés sur 7 ou
// 30 jours, par jour, conversation, projet et modèle, calculés localement à partir des
// `.jsonl` (src-tauri/src/usage.rs). Équivalent indicatif au tarif de l'API, désactivable.
// Graphique en SVG à la main (aucune bibliothèque).

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api, type Config, type ConversationUsage, type DayUsage, type ProjectInfo, type Tokens, type UsageReport } from "../api";
import { locale, t } from "../i18n";
import { projectName } from "../util";
import {
  byModel, byProject, cacheRate, costOfModels, fillDays, periodBounds, periodTotals, PRICES_DATE, rereadOf, topConversations, totalOf,
  type UsageRow,
} from "../usage";

interface Props {
  config: Config;
  projects: Map<string, ProjectInfo>;
  /** Ouvre une conversation (son onglet, ou les archives). */
  onOpenConversation: (sessionId: string) => void;
  onError: (e: unknown) => void;
}

const PERIODS = [7, 30] as const;
type Period = (typeof PERIODS)[number];

function loadPeriod(): Period {
  try {
    return localStorage.getItem("usagePeriod") === "30" ? 30 : 7;
  } catch {
    return 7;
  }
}
function loadShowCost(): boolean {
  try {
    return localStorage.getItem("usageShowCost") !== "0";
  } catch {
    return true;
  }
}
function savePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* stockage indisponible : on ignore */
  }
}

/** « 38 k », « 1,2 M » (langue de l'interface). */
export function formatTokens(n: number): string {
  return new Intl.NumberFormat(locale(), { notation: "compact", maximumFractionDigits: 1 }).format(n);
}
/** « 12,40 $ » / « $12.40 ». */
export function formatUsd(n: number): string {
  return new Intl.NumberFormat(locale(), { style: "currency", currency: "USD", maximumFractionDigits: n < 10 ? 2 : 0 }).format(n);
}
const formatPct = (r: number) => new Intl.NumberFormat(locale(), { style: "percent", maximumFractionDigits: 0 }).format(r);

/** Infobulle détaillée d'un ensemble de jetons. */
export function tokensTitle(tk: Tokens, sub?: Tokens): string {
  const lines = [
    t("app.usage.detail.input", { tokens: formatTokens(tk.input) }),
    t("app.usage.detail.cacheWrite", { tokens: formatTokens(tk.cacheWrite) }),
    t("app.usage.detail.cacheRead", { tokens: formatTokens(tk.cacheRead) }),
    t("app.usage.detail.output", { tokens: formatTokens(tk.output) }),
  ];
  if (sub && totalOf(sub) > 0) lines.push(t("app.usage.detail.subagents", { tokens: formatTokens(totalOf(sub)) }));
  return lines.join("\n");
}

export function UsageView({ config, projects, onOpenConversation, onError }: Props) {
  const [period, setPeriod] = useState<Period>(loadPeriod);
  const [showCost, setShowCost] = useState(loadShowCost);
  const [report, setReport] = useState<UsageReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const bounds = periodBounds(period);

  useEffect(() => {
    let alive = true;
    const b = periodBounds(period);
    setLoading(true);
    api
      .usageReport(b.from, b.to, b.offsetMin)
      .then((r) => alive && setReport(r), onError)
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [period, refresh]);

  const choosePeriod = (p: Period) => {
    setPeriod(p);
    savePref("usagePeriod", String(p));
  };
  const toggleCost = () => {
    setShowCost((s) => {
      savePref("usageShowCost", s ? "0" : "1");
      return !s;
    });
  };

  const projectLabel = (key: string, path: string | null) => {
    const p = projects.get(key);
    if (p) return projectName(p, config);
    return config.projects[key]?.displayName?.trim() || path?.split(/[\\/]/).filter(Boolean).pop() || key;
  };

  const days = report ? fillDays(report.days, bounds.keys) : [];
  const totals = periodTotals(days);
  const rate = cacheRate(totals.tokens);
  const conversations = report?.conversations ?? [];
  const totalCost = conversations.reduce((s, c) => s + costOfModels(c.models), 0);
  const empty = report !== null && conversations.length === 0;

  return (
    <main className="main">
      <header className="project-header">
        <div className="project-title">
          <h2>{t("app.usage.title")}</h2>
          <span className="usage-actions">
            {PERIODS.map((p) => (
              <button key={p} className={"toggle" + (period === p ? " on" : "")} onClick={() => choosePeriod(p)}>
                {t("app.usage.period", { days: p })}
              </button>
            ))}
            <label className={"toggle" + (showCost ? " on" : "")} title={t("app.usage.costTooltip", { date: PRICES_DATE })}>
              <input type="checkbox" checked={showCost} onChange={toggleCost} />
              {t("app.usage.showCost")}
            </label>
            <button className="icon-btn" title={t("app.usage.refresh")} onClick={() => setRefresh((n) => n + 1)} disabled={loading}>
              <RefreshCw size={15} className={loading ? "spin" : ""} />
            </button>
          </span>
        </div>
        <p className="muted">{t("app.usage.intro")}</p>
      </header>
      <div className="session-list usage-view">
        {report === null ? (
          <p className="muted">{t("app.usage.loading")}</p>
        ) : empty ? (
          <p className="muted">{t("app.usage.empty")}</p>
        ) : (
          <>
            <div className="usage-tiles">
              <Tile label={t("app.usage.reread")} value={formatTokens(rereadOf(totals.tokens))} hint={t("app.usage.rereadHint")} kind="reread" />
              <Tile label={t("app.usage.cacheRead")} value={formatTokens(totals.tokens.cacheRead)} hint={t("app.usage.cacheReadHint")} kind="cache" />
              <Tile label={t("app.usage.output")} value={formatTokens(totals.tokens.output)} hint={t("app.usage.outputHint")} kind="output" />
              <Tile label={t("app.usage.cacheRate")} value={rate === null ? "—" : formatPct(rate)} hint={t("app.usage.cacheRateHint")} />
              {showCost && (
                <Tile label={t("app.usage.cost")} value={`~${formatUsd(totalCost)}`} hint={t("app.usage.costTooltip", { date: PRICES_DATE })} />
              )}
            </div>
            {totalOf(totals.subagents) > 0 && (
              <p className="muted usage-sub">
                {t("app.usage.subagentsShare", {
                  tokens: formatTokens(totalOf(totals.subagents)),
                  pct: formatPct(totalOf(totals.subagents) / Math.max(1, totalOf(totals.tokens))),
                })}
              </p>
            )}

            <h3 className="archives-heading">{t("app.usage.byDay")}</h3>
            <DayChart days={days} />

            <h3 className="archives-heading">{t("app.usage.topConversations")}</h3>
            <div className="usage-table">
              {topConversations(conversations).map((c) => (
                <ConversationLine
                  key={c.sessionId}
                  c={c}
                  cost={showCost ? c.cost : null}
                  project={projectLabel(c.projectKey, c.projectPath)}
                  onOpen={() => onOpenConversation(c.sessionId)}
                />
              ))}
            </div>

            <div className="usage-columns">
              <div>
                <h3 className="archives-heading">{t("app.usage.byProject")}</h3>
                <RowList
                  rows={byProject(conversations)}
                  label={(r) => projectLabel(r.key, conversations.find((c) => c.projectKey === r.key)?.projectPath ?? null)}
                  showCost={showCost}
                />
              </div>
              <div>
                <h3 className="archives-heading">{t("app.usage.byModel")}</h3>
                <RowList rows={byModel(conversations)} label={(r) => r.key || t("app.usage.unknownModel")} showCost={showCost} />
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

function Tile({ label, value, hint, kind }: { label: string; value: string; hint: string; kind?: string }) {
  return (
    <div className="usage-tile" title={hint}>
      <span className="usage-tile-label">
        {kind && <i className={`usage-swatch ${kind}`} />}
        {label}
      </span>
      <span className="usage-tile-value">{value}</span>
    </div>
  );
}

const CHART_H = 140;

/** Barres empilées par jour : relus sans cache, cache lu, sortie. */
function DayChart({ days }: { days: DayUsage[] }) {
  const max = Math.max(1, ...days.map((d) => totalOf(d.tokens)));
  const slot = 100 / Math.max(1, days.length);
  const barW = slot * 0.7;
  const fmtDay = new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short" });
  const dateOf = (key: string) => {
    const [y, m, d] = key.split("-").map(Number);
    return new Date(y, m - 1, d);
  };
  // Sur 30 jours, une date tous les cinq jours (en comptant depuis aujourd'hui).
  const every = days.length > 14 ? 5 : 1;
  return (
    <div className="usage-chart">
      <svg viewBox={`0 0 100 ${CHART_H}`} preserveAspectRatio="none" role="img" aria-label={t("app.usage.byDay")}>
        {days.map((d, i) => {
          const x = i * slot + (slot - barW) / 2;
          const parts: [string, number][] = [
            ["reread", rereadOf(d.tokens)],
            ["cache", d.tokens.cacheRead],
            ["output", d.tokens.output],
          ];
          let y = CHART_H;
          return (
            <g key={d.day}>
              <title>{`${fmtDay.format(dateOf(d.day))}\n${tokensTitle(d.tokens, d.subagents)}`}</title>
              <rect x={i * slot} y={0} width={slot} height={CHART_H} className="usage-hit" />
              {parts.map(([kind, v]) => {
                const h = (v / max) * CHART_H;
                y -= h;
                return h > 0 ? <rect key={kind} x={x} y={y} width={barW} height={h} className={`usage-bar ${kind}`} /> : null;
              })}
            </g>
          );
        })}
      </svg>
      <div className="usage-axis">
        {days.map((d, i) => (
          <span key={d.day} style={{ width: `${slot}%` }}>
            {(days.length - 1 - i) % every === 0 ? fmtDay.format(dateOf(d.day)) : ""}
          </span>
        ))}
      </div>
      <div className="usage-legend">
        <span><i className="usage-swatch reread" />{t("app.usage.reread")}</span>
        <span><i className="usage-swatch cache" />{t("app.usage.cacheRead")}</span>
        <span><i className="usage-swatch output" />{t("app.usage.output")}</span>
        <span className="usage-scale">{t("app.usage.max", { tokens: formatTokens(max) })}</span>
      </div>
    </div>
  );
}

function ConversationLine({ c, cost, project, onOpen }: { c: ConversationUsage; cost: number | null; project: string; onOpen: () => void }) {
  const rate = cacheRate(c.tokens);
  return (
    <button className="usage-row clickable" onClick={onOpen} title={`${t("app.usage.open")}\n${tokensTitle(c.tokens, c.subagents)}`}>
      <span className="usage-row-main">
        <span className="usage-row-title">{c.title}</span>
        <span className="usage-row-sub">
          {project}
          {c.archived && ` · ${t("app.search.archived")}`}
          {totalOf(c.subagents) > 0 && ` · ${t("app.usage.withSubagents", { tokens: formatTokens(totalOf(c.subagents)) })}`}
        </span>
      </span>
      <span className="usage-row-num">{t("app.usage.rereadShort", { tokens: formatTokens(rereadOf(c.tokens)) })}</span>
      <span className="usage-row-num">{rate === null ? "—" : t("app.usage.cacheShort", { pct: formatPct(rate) })}</span>
      <span className="usage-row-num strong">{cost !== null ? `~${formatUsd(cost)}` : formatTokens(totalOf(c.tokens))}</span>
    </button>
  );
}

function RowList({ rows, label, showCost }: { rows: UsageRow[]; label: (r: UsageRow) => string; showCost: boolean }) {
  return (
    <div className="usage-table">
      {rows.map((r) => (
        <div key={r.key} className="usage-row" title={tokensTitle(r.tokens, r.subagents)}>
          <span className="usage-row-main">
            <span className="usage-row-title">{label(r)}</span>
          </span>
          <span className="usage-row-num">{formatTokens(totalOf(r.tokens))}</span>
          {showCost && <span className="usage-row-num strong">~{formatUsd(r.cost)}</span>}
        </div>
      ))}
    </div>
  );
}
