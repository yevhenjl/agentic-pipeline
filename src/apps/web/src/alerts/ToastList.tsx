import type { Toast } from './toasts'

/** The notifications region. Text and note are rendered as text only (FR-047). */
export function Toasts({ visible, hidden }: { visible: Toast[]; hidden: number }) {
  return (
    <section aria-label="Notifications" aria-live="polite">
      {visible.map((toast) => (
        <div key={toast.id} role="alert">
          <span>{toast.text}</span>
          {toast.note !== null ? <span> {toast.note}</span> : null}
        </div>
      ))}
      {hidden > 0 ? <p>{`+${String(hidden)} more`}</p> : null}
    </section>
  )
}
