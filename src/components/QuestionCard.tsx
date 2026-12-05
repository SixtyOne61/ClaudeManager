// Carte de questions (ticket 13, même voie que la carte de permission, ADR 0008, voir
// src/questionPrompt.ts) : les questions `AskUserQuestion` de Claude Code affichées dans la
// conversation, à la place de la zone de saisie, en formulaire (style des séries de questions,
// Grill) : une question par bloc, options cliquables (choix unique ou multiple), champ
// « Autre réponse » si Claude Code le propose.
//
// Seul le clic sur « Envoyer les réponses » répond : l'app envoie alors au terminal les mêmes
// touches qu'au clavier, en relisant l'écran à chaque étape. « Ouvrir le terminal » reste
// toujours possible.

import { useState } from "react";
import { Check, Circle, CircleDot, Loader2, MessageCircleQuestion, PenLine, SendHorizontal, Square, SquareCheck, SquareTerminal } from "lucide-react";
import { isQuestionAnswered, setOtherText, toggleChoice, type AskQuestion, type QuestionAnswer } from "../questionPrompt";
import { modKey } from "../util";
import { t } from "../i18n";

interface Props {
  questions: AskQuestion[];
  /** Claude Code propose une réponse libre (« Type something. »). */
  other: boolean;
  /** `reading` : écran pas encore lu ; `sending` / `sent` : réponses parties, carte grisée. */
  phase: "reading" | "shown" | "sending" | "sent";
  onSend: (answers: QuestionAnswer[]) => void;
  /** Échap dans la carte : refus, comme au clavier. */
  onCancel: () => void;
  onOpenTerminal: () => void;
}

export function QuestionCard({ questions, other, phase, onSend, onCancel, onOpenTerminal }: Props) {
  const [answers, setAnswers] = useState<QuestionAnswer[]>(() => questions.map(() => ({ choices: [], other: "" })));
  /** Questions dont le champ « Autre réponse » est ouvert. */
  const [otherOpen, setOtherOpen] = useState<boolean[]>(() => questions.map(() => false));
  const disabled = phase !== "shown";
  const answered = answers.filter(isQuestionAnswered).length;
  const complete = answered === questions.length;

  const setAnswer = (i: number, a: QuestionAnswer) => setAnswers((all) => all.map((x, k) => (k === i ? a : x)));
  const choose = (i: number, option: number) => {
    setAnswer(i, toggleChoice(questions[i], answers[i], option));
    // Choix unique : une option ferme la réponse libre.
    if (!questions[i].multiSelect) setOtherOpen((o) => o.map((x, k) => (k === i ? false : x)));
  };
  const openOther = (i: number) => {
    const open = !otherOpen[i];
    setOtherOpen((o) => o.map((x, k) => (k === i ? open : x)));
    if (!open) setAnswer(i, { ...answers[i], other: "" });
    else if (!questions[i].multiSelect) setAnswer(i, { choices: [], other: answers[i].other });
  };
  const send = () => {
    if (!disabled && complete) onSend(answers);
  };

  return (
    <div
      className="permission-card question-card"
      role="dialog"
      aria-label={t("conversation.question.label", { count: questions.length })}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !disabled) {
          e.preventDefault();
          onCancel();
        } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
          e.preventDefault();
          send();
        }
      }}
    >
      <div className="permission-head">
        <MessageCircleQuestion size={14} />
        <span className="permission-label">{t("conversation.question.label", { count: questions.length })}</span>
        {questions.length > 1 && <span className="permission-tool">{t("conversation.question.progress", { answered, total: questions.length })}</span>}
      </div>
      <div className="question-list">
        {questions.map((q, i) => {
          const a = answers[i];
          const done = isQuestionAnswered(a);
          return (
            <div key={i} className={"grill-q" + (done ? " done" : "")}>
              <div className="grill-q-head">
                {q.header && <span className="grill-num">{q.header}</span>}
                <span className="grill-title">{q.question}</span>
                {done && <Check size={13} className="grill-q-check" />}
              </div>
              {q.multiSelect && <div className="permission-detail">{t("conversation.question.multi")}</div>}
              <div className="question-options" role={q.multiSelect ? "group" : "radiogroup"}>
                {q.options.map((o, k) => {
                  const on = a.choices.includes(k);
                  const Icon = q.multiSelect ? (on ? SquareCheck : Square) : on ? CircleDot : Circle;
                  return (
                    <button
                      key={k}
                      className={"permission-option question-option" + (on ? " selected" : "")}
                      role={q.multiSelect ? "checkbox" : "radio"}
                      aria-checked={on}
                      disabled={disabled}
                      onClick={() => choose(i, k)}
                    >
                      <Icon size={13} className="question-mark" />
                      <span className="question-option-text">
                        <span className="permission-option-label">{o.label}</span>
                        {o.description && <span className="question-option-desc">{o.description}</span>}
                      </span>
                    </button>
                  );
                })}
                {other && (
                  <button
                    className={"permission-option question-option" + (otherOpen[i] ? " selected" : "")}
                    aria-pressed={otherOpen[i]}
                    disabled={disabled}
                    onClick={() => openOther(i)}
                  >
                    <PenLine size={13} className="question-mark" />
                    <span className="permission-option-label">{t("conversation.question.other")}</span>
                  </button>
                )}
              </div>
              {other && otherOpen[i] && (
                <textarea
                  className="grill-q-text"
                  rows={1}
                  autoFocus
                  disabled={disabled}
                  value={a.other}
                  placeholder={t("conversation.question.otherPlaceholder")}
                  onChange={(e) => setAnswer(i, setOtherText(q, a, e.target.value))}
                />
              )}
            </div>
          );
        })}
      </div>
      <div className="permission-foot">
        {phase === "reading" && (
          <span className="permission-status">
            <Loader2 size={13} className="spin" /> {t("conversation.permission.reading")}
          </span>
        )}
        {(phase === "sending" || phase === "sent") && (
          <span className="permission-status">
            <Loader2 size={13} className="spin" /> {t(phase === "sending" ? "conversation.question.sending" : "conversation.permission.waiting")}
          </span>
        )}
        <button className="btn small ghost" onClick={onOpenTerminal} title={t("conversation.permission.openTerminalTitle")}>
          <SquareTerminal size={13} /> {t("conversation.permission.openTerminal")}
        </button>
        <button
          className="btn small primary"
          onClick={send}
          disabled={disabled || !complete}
          title={complete ? t("conversation.question.sendTitle", { shortcut: modKey }) : t("conversation.question.sendIncomplete")}
        >
          <SendHorizontal size={13} /> {t("conversation.question.send", { count: questions.length })}
        </button>
      </div>
    </div>
  );
}
