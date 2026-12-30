// Erreur pendant le rendu : un écran d'erreur à la place de ce qui a échoué, au lieu d'une fenêtre
// vide. Un autour de chaque fenêtre (main.tsx), un par onglet de conversation (TerminalTabs.tsx) et
// un autour de la vue principale (App.tsx).
//
// Cet écran ne dépend ni des traductions ni des autres composants de l'app (voir src/errorReport.ts).
// Un terminal dont l'onglet a échoué tourne toujours dans le backend : « Réessayer » s'y rattache.

import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { errorDetails, errorTexts, thrownMessage } from "../errorReport";

interface Props {
  /** Ce qui est protégé : une fenêtre (`sideWindow` : Review, Changements) se recharge, un onglet ou une vue se réessaie. */
  scope: "window" | "sideWindow" | "tab" | "view";
  /** Autre valeur : autre contenu, l'erreur du précédent est oubliée. */
  resetKey?: string;
  /** Contenu masqué (onglet en arrière-plan) : son erreur l'est aussi. */
  hidden?: boolean;
  children: ReactNode;
}

interface State {
  /** Dans un objet : n'importe quelle valeur peut être lancée, même null. */
  failure: { thrown: unknown; at: Date } | null;
  componentStack: string | null;
  resetKey?: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { failure: null, componentStack: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(thrown: unknown): Partial<State> {
    return { failure: { thrown, at: new Date() }, componentStack: null };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.resetKey ? null : { failure: null, componentStack: null, resetKey: props.resetKey };
  }

  componentDidCatch(_: unknown, info: ErrorInfo) {
    this.setState({ componentStack: info.componentStack ?? null });
  }

  render() {
    const { failure, componentStack } = this.state;
    if (!failure) return this.props.children;
    if (this.props.hidden) return null;
    return (
      <ErrorScreen
        scope={this.props.scope}
        thrown={failure.thrown}
        at={failure.at}
        componentStack={componentStack}
        onRetry={() => this.setState({ failure: null, componentStack: null })}
      />
    );
  }
}

interface ScreenProps {
  scope: Props["scope"];
  thrown: unknown;
  at: Date;
  componentStack: string | null;
  onRetry: () => void;
}

function ErrorScreen({ scope, thrown, at, componentStack, onRetry }: ScreenProps) {
  const texts = errorTexts();
  const isWindow = scope === "window" || scope === "sideWindow";
  const [version, setVersion] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    getVersion().then(setVersion, () => {});
  }, []);
  const details = errorDetails(thrown, componentStack, { version, at });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(details);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      setOpen(true); // presse-papiers refusé : à copier à la main
    }
  };

  return (
    <div className="error-screen" role="alert">
      <div className="error-screen-body">
        <h2>{isWindow ? texts.windowTitle : texts[`${scope}Title`]}</h2>
        <p className="error-screen-message">{thrownMessage(thrown)}</p>
        <p>{texts[`${scope}Help`]}</p>
        <div className="error-screen-actions">
          <button className="btn primary" onClick={isWindow ? () => window.location.reload() : onRetry}>
            {isWindow ? texts.reload : texts.retry}
          </button>
          <button className="btn" onClick={() => void copy()}>
            {copied ? texts.copied : texts.copy}
          </button>
        </div>
        <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>{texts.details}</summary>
          <pre>{details}</pre>
        </details>
      </div>
    </div>
  );
}
