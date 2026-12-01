// Liste « À lancer » d'un projet : prompts préparés à l'avance, lancés à la main plus tard
// (voir src/pendingPrompts.ts). Affichée en haut de la vue projet.

import { useEffect, useRef, useState } from "react";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronDown, ChevronRight, GripVertical, LoaderCircle, Play, Plus, Trash2, TriangleAlert } from "lucide-react";
import type { Config, PendingPrompt } from "../api";
import { Modal } from "./Dialogs";
import { modKey } from "../util";
import { t } from "../i18n";
import {
  addPendingPrompt,
  editPendingPrompt,
  movePendingPrompt,
  pendingPromptsOf,
  promptTitle,
  removePendingPrompt,
  type PromptRun,
} from "../pendingPrompts";

/**
 * Zone de texte multi-lignes : Ctrl+Entrée (⌘+Entrée) valide, Échap annule. Un texte vide
 * ou blanc ne se valide pas.
 */
export function PendingPromptEditor(props: { initial?: string; onSubmit: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(props.initial ?? "");
  const area = useRef<HTMLTextAreaElement>(null);
  const valid = text.trim().length > 0;
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const submit = () => {
    if (valid) props.onSubmit(text);
  };
  return (
    <div className="pending-editor">
      <textarea
        ref={area}
        value={text}
        rows={4}
        placeholder={t("pendingPrompts.placeholder")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            props.onCancel();
          }
        }}
      />
      <div className="pending-editor-bar">
        <span className="pending-editor-hint">{t("pendingPrompts.editorHint", { mod: modKey })}</span>
        <button className="btn small" onClick={props.onCancel}>
          {t("common.cancel")}
        </button>
        <button className="btn small primary" disabled={!valid} onClick={submit}>
          {t("pendingPrompts.save")}
        </button>
      </div>
    </div>
  );
}

/** Fenêtre de saisie d'un prompt en attente, ouverte depuis le pied d'une conversation. */
export function PendingPromptDialog(props: { project: string; onSubmit: (text: string) => void; onClose: () => void }) {
  return (
    <Modal title={t("pendingPrompts.dialogTitle", { project: props.project })} onClose={props.onClose}>
      <PendingPromptEditor onSubmit={props.onSubmit} onCancel={props.onClose} />
    </Modal>
  );
}

function PendingRow(props: {
  prompt: PendingPrompt;
  run?: PromptRun;
  canLaunch: boolean;
  onLaunch: () => void;
  editing: boolean;
  onEdit: () => void;
  onSave: (text: string) => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  const { prompt: p } = props;
  const launching = props.run?.status === "launching";
  const sortable = useSortable({ id: p.id, disabled: props.editing || launching });
  const style = { transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition, opacity: sortable.isDragging ? 0.5 : 1 };
  if (props.editing) {
    return (
      <div className="pending-row editing" ref={sortable.setNodeRef} style={style}>
        <PendingPromptEditor initial={p.text} onSubmit={props.onSave} onCancel={props.onCancel} />
      </div>
    );
  }
  return (
    <div className="pending-row" ref={sortable.setNodeRef} style={style}>
      <span className="grip pending-grip" title={t("pendingPrompts.drag")} {...sortable.attributes} {...sortable.listeners}>
        <GripVertical size={14} />
      </span>
      <button className="pending-text" title={p.text} disabled={launching} onClick={props.onEdit}>
        {promptTitle(p.text)}
      </button>
      {props.run?.status === "error" && (
        <span className="pending-error" title={props.run.error}>
          <TriangleAlert size={13} /> {props.run.error}
        </span>
      )}
      {launching ? (
        <span className="pending-launching">
          <LoaderCircle size={13} className="spin" /> {t("pendingPrompts.launching")}
        </span>
      ) : (
        <button
          className="btn small"
          disabled={!props.canLaunch}
          title={props.canLaunch ? t("pendingPrompts.launchHint") : t("pendingPrompts.launchDisabled")}
          onClick={props.onLaunch}
        >
          <Play size={12} /> {t("pendingPrompts.launch")}
        </button>
      )}
      <button className="icon-btn danger" title={t("pendingPrompts.delete")} disabled={launching} onClick={props.onDelete}>
        <Trash2 size={14} />
      </button>
    </div>
  );
}

export function PendingPrompts(props: {
  projectKey: string;
  /** Saisie d'un nouveau prompt ouverte (état tenu par la vue projet, dont le bouton d'en-tête l'ouvre). */
  adding: boolean;
  onAddingChange: (adding: boolean) => void;
  config: Config;
  onConfigChange: (change: (c: Config) => Config) => void;
  /** Lancements en cours ou échoués, par id de prompt. */
  runs: Record<string, PromptRun>;
  /** Faux quand le dossier du projet est introuvable : « Lancer » est désactivé. */
  canLaunch: boolean;
  onLaunch: (prompt: PendingPrompt) => void;
}) {
  const { projectKey: key, config } = props;
  const list = pendingPromptsOf(config, key);
  const [collapsed, setCollapsed] = useState(false);
  const { adding, onAddingChange: setAdding } = props;
  const [editingId, setEditingId] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const change = props.onConfigChange;

  // Un autre projet : on repart d'un bloc propre.
  useEffect(() => {
    setAdding(false);
    setEditingId(null);
  }, [key]);

  const onDragEnd = (e: DragEndEvent) => {
    if (e.over && e.active.id !== e.over.id) change((c) => movePendingPrompt(c, key, String(e.active.id), String(e.over!.id)));
  };

  if (list.length === 0 && !adding) return null;

  return (
    <div className="pending-block">
      <div className="pending-header">
        <button
          className="icon-btn bare"
          title={collapsed ? t("pendingPrompts.expand") : t("pendingPrompts.collapse")}
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
        <span className="pending-title">{t("pendingPrompts.title")}</span>
        <span className="count">{list.length}</span>
        <button
          className="icon-btn"
          title={t("pendingPrompts.addHint")}
          onClick={() => {
            setCollapsed(false);
            setAdding(true);
          }}
        >
          <Plus size={14} />
        </button>
      </div>
      {!collapsed && (
        <>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={list.map((p) => p.id)} strategy={verticalListSortingStrategy}>
              {list.map((p) => (
                <PendingRow
                  key={p.id}
                  prompt={p}
                  run={props.runs[p.id]}
                  canLaunch={props.canLaunch}
                  onLaunch={() => props.onLaunch(p)}
                  editing={editingId === p.id}
                  onEdit={() => setEditingId(p.id)}
                  onSave={(text) => {
                    change((c) => editPendingPrompt(c, key, p.id, text));
                    setEditingId(null);
                  }}
                  onCancel={() => setEditingId(null)}
                  onDelete={() => change((c) => removePendingPrompt(c, key, p.id))}
                />
              ))}
            </SortableContext>
          </DndContext>
          {adding && (
            <PendingPromptEditor
              onSubmit={(text) => {
                change((c) => addPendingPrompt(c, key, text));
                setAdding(false);
              }}
              onCancel={() => setAdding(false)}
            />
          )}
        </>
      )}
    </div>
  );
}
