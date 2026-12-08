// « Vue Chantier » : avancement des tickets du `.scratch/` d'un projet, affichée dans la zone
// principale comme la vue Hub (voir .scratch/chantier/spec.md, « Vue Chantier »). Lots avec
// leur barre de progression (en cours, puis non terminés, puis terminés repliés en bas) ;
// un lot déplié montre le lien vers sa spec et ses tickets en trois groupes. Cliquer le titre
// d'un ticket ouvre son fichier. L'app lit les fichiers sans jamais les modifier.
//
// Tant que la vue est ouverte, le backend surveille `.scratch/` (voir chantier_watch.rs) et
// l'évènement `chantier-changed` fait relire le chantier, sans replier ni déplier les lots.

import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { ChevronDown, ChevronRight, ClipboardList, FileText } from "lucide-react";
import { api, type Lot, type ProjectInfo, type Ticket } from "../../api";
import { colorStyle } from "../../util";
import { t } from "../../i18n";
import { lotProgress, lotState, sortLots, ticketGroups, ticketNumber } from "./board";

/** Évènement du backend : le `.scratch/` d'un projet surveillé a changé (dossier du projet). */
const EVT_CHANGED = "chantier-changed";

interface Props {
  project: ProjectInfo;
  name: string;
  color: string | null | undefined;
  onError: (e: unknown) => void;
}

export function ChantierView({ project, name, color, onError }: Props) {
  // null : lecture en cours.
  const [lots, setLots] = useState<Lot[] | null>(null);
  // Lots dépliés ou repliés à la main (par dossier) ; sinon, seuls les lots terminés sont repliés.
  const [toggled, setToggled] = useState<Map<string, boolean>>(new Map());

  const path = project.path;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  // Lecture initiale (avec « Lecture… ») ou relecture après un changement (sans).
  const read = useCallback(
    (alive: () => boolean) =>
      path
        ? api
            .chantierRead(path)
            .then((l) => alive() && setLots(sortLots(l)))
            .catch((e) => {
              if (!alive()) return;
              setLots((prev) => prev ?? []);
              onErrorRef.current(e);
            })
        : setLots([]),
    [path],
  );

  useEffect(() => {
    setLots(null);
    setToggled(new Map());
    let alive = true;
    const isAlive = () => alive;
    read(isAlive);
    if (!path) return;
    api.chantierWatch(path).catch(() => {});
    const off = listen<string>(EVT_CHANGED, (e) => {
      if (e.payload === path) read(isAlive);
    });
    return () => {
      alive = false;
      off.then((f) => f());
      api.chantierUnwatch(path).catch(() => {});
    };
  }, [path, read]);

  const openFile = (rel: string) => path && api.chantierOpen(path, rel).catch(onError);
  const isOpen = (lot: Lot) => toggled.get(lot.dir) ?? lotState(lot) !== "finished";
  const toggle = (lot: Lot) => setToggled((m) => new Map(m).set(lot.dir, !isOpen(lot)));

  return (
    <main className="main chantier-view">
      <header className="project-header" style={colorStyle(color)}>
        <div className="project-title">
          <h2>
            <ClipboardList size={18} className="chantier-view-icon" aria-hidden /> {t("chantier.view.title", { project: name })}
          </h2>
        </div>
        <p className="muted">{t("chantier.view.intro")}</p>
      </header>
      <div className="session-list chantier-body">
        {lots === null ? (
          <p className="muted">{t("chantier.view.loading")}</p>
        ) : lots.length === 0 ? (
          <p className="muted">{t("chantier.view.empty")}</p>
        ) : (
          lots.map((lot) => <LotBlock key={lot.dir} lot={lot} open={isOpen(lot)} onToggle={() => toggle(lot)} onOpenFile={openFile} />)
        )}
      </div>
    </main>
  );
}

function LotBlock({ lot, open, onToggle, onOpenFile }: { lot: Lot; open: boolean; onToggle: () => void; onOpenFile: (rel: string) => void }) {
  const progress = lotProgress(lot);
  const state = lotState(lot);
  const percent = progress.total > 0 ? (progress.done / progress.total) * 100 : 0;
  const groups = ticketGroups(lot);
  return (
    <section className={"chantier-lot" + (state === "finished" ? " finished" : "")}>
      <div className="chantier-lot-head" onClick={onToggle} title={open ? t("common.collapse") : t("common.expand")}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span className="chantier-lot-title">{lot.title}</span>
        {lot.kind === "phase" && <span className="chantier-kind">{t("chantier.lot.phase")}</span>}
        <span className="chantier-progress" title={lot.dir}>
          <span className="chantier-bar">
            <span className="chantier-bar-fill" style={{ width: `${percent}%` }} />
          </span>
          <span className="chantier-progress-text">{t("chantier.lot.progress", { done: progress.done, total: progress.total })}</span>
        </span>
      </div>
      {open && (
        <div className="chantier-lot-body">
          {lot.spec && (
            <button className="link-btn chantier-spec" onClick={() => onOpenFile(lot.spec!)}>
              <FileText size={13} /> {t("chantier.lot.openSpec")}
            </button>
          )}
          {lot.tickets.length === 0 && <p className="muted">{t("chantier.lot.noTickets")}</p>}
          <TicketGroup label={t("chantier.group.todo")} tickets={groups.todo} onOpenFile={onOpenFile} />
          <TicketGroup label={t("chantier.group.inProgress")} tickets={groups.inProgress} onOpenFile={onOpenFile} />
          <TicketGroup label={t("chantier.group.done")} tickets={groups.done} onOpenFile={onOpenFile} />
        </div>
      )}
    </section>
  );
}

function TicketGroup({ label, tickets, onOpenFile }: { label: string; tickets: Ticket[]; onOpenFile: (rel: string) => void }) {
  if (tickets.length === 0) return null;
  return (
    <div className="chantier-group">
      <h4 className="chantier-group-title">
        {label} <span className="count">{tickets.length}</span>
      </h4>
      {tickets.map((tk) => (
        <div key={tk.path} className={"chantier-ticket" + (tk.group === "wontfix" ? " wontfix" : "")}>
          <span className="chantier-ticket-number">{ticketNumber(tk.number)}</span>
          <button className="link-btn chantier-ticket-title" title={tk.path} onClick={() => onOpenFile(tk.path)}>
            {tk.title}
          </button>
          {tk.unknownStatus && tk.status && <span className="chantier-status">{tk.status}</span>}
          {tk.group === "wontfix" && <span className="chantier-status">wontfix</span>}
          {tk.blocked && tk.group !== "done" && tk.group !== "wontfix" && (
            <span className="chantier-blocked">{t("chantier.ticket.blockedBy", { numbers: tk.blockedBy.map(ticketNumber).join(", ") })}</span>
          )}
        </div>
      ))}
    </div>
  );
}
