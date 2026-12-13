import { X } from "lucide-react";
import { dismissToast, useToasts } from "../toasts";

/** Messages éphémères (voir src/toasts.ts). */
export function Toasts() {
  const toasts = useToasts();
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={"toast" + (t.error ? " error" : "")}>
          <span>{t.text}</span>
          <button className="icon-btn bare" onClick={() => dismissToast(t.id)}>
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
