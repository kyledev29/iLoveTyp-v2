import { useEffect, useId, type ReactNode } from "react";
import { X } from "lucide-react";
import { useI18n } from "../i18n";

const sizes = { md: "max-w-md", lg: "max-w-xl", xl: "max-w-4xl h-[min(44rem,90vh)]" };

export function Dialog({
  title, onClose, children, footer, wide, size,
}: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; size?: keyof typeof sizes }) {
  const { t } = useI18n();
  const id = useId();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        onMouseDown={(e) => e.stopPropagation()}
        className={`flex max-h-[90vh] w-full flex-col rounded-lg border border-line bg-surface shadow-xl ${sizes[size ?? (wide ? "lg" : "md")]}`}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-line px-5 py-3.5">
          <h2 id={id} className="text-base font-semibold">{title}</h2>
          <button onClick={onClose} aria-label={t("common.close")} className="rounded p-1 text-muted hover:bg-sunken hover:text-fg">
            <X size={18} />
          </button>
        </div>
        <div className={`min-h-0 flex-1 ${size === "xl" ? "overflow-hidden" : "overflow-y-auto px-5 py-4"}`}>{children}</div>
        {footer && <div className="flex shrink-0 justify-end gap-2 border-t border-line px-5 py-3.5">{footer}</div>}
      </div>
    </div>
  );
}
