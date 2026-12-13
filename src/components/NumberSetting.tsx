import { useEffect, useRef, useState } from "react";
import { clampInt } from "../util";

/**
 * Champ numérique d'un réglage, enregistré quand il perd le focus, sur Entrée, ou quand il
 * disparaît (changement d'onglet, fermeture). Une saisie vide ou invalide est abandonnée ; la
 * valeur est bornée.
 */
export function NumberSetting(props: {
  before: string;
  after: string;
  min: number;
  max: number;
  step: number;
  value: number;
  disabled: boolean;
  onCommit: (n: number) => void;
}) {
  const [text, setText] = useState(String(props.value));
  useEffect(() => setText(String(props.value)), [props.value]);
  const latest = useRef({ text, props });
  latest.current = { text, props };
  const commit = () => {
    const { text, props: p } = latest.current;
    const n = Number(text);
    if (text.trim() === "" || !Number.isFinite(n)) {
      setText(String(p.value));
      return;
    }
    const clamped = clampInt(n, p.min, p.max);
    setText(String(clamped));
    if (clamped !== p.value) p.onCommit(clamped);
  };
  useEffect(() => () => commit(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="settings-inline">
      {props.before}
      <input
        type="number"
        min={props.min}
        max={props.max}
        step={props.step}
        value={text}
        disabled={props.disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
      />
      {props.after}
    </label>
  );
}
