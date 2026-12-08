import { useEffect, useRef, useState } from 'preact/hooks'
import { t } from '../i18n'
import { IconButton } from './IconButton'

export interface ConfirmRemoveProps {
  /** Accessible name of the remove control; it also names the confirm group. */
  label: string
  /** The question shown in the confirm group. */
  question: string
  /** True while the removal is written: both buttons are disabled. */
  busy?: boolean
  /** Runs only after "Xóa". "Hủy" never calls it. */
  onConfirm(): Promise<void> | void
  class?: string
}

/**
 * Remove control with an inline confirmation: the trash button opens a group with the question, "Xóa" and "Hủy".
 * Focus moves to "Xóa" on open and back to the trash button on "Hủy" (pattern of OutcomeUndo). Nothing is written
 * until "Xóa".
 */
export function ConfirmRemove({ label, question, busy = false, onConfirm, class: cls = '' }: ConfirmRemoveProps) {
  const [confirming, setConfirming] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  // Set when the group closes, so focus goes back to the trash button once it is rendered again.
  const returnFocus = useRef(false)

  useEffect(() => {
    const target = wrapRef.current?.querySelector<HTMLButtonElement>(confirming ? '[data-confirm-yes]' : '[data-remove]')
    if (confirming) target?.focus()
    else if (returnFocus.current) {
      returnFocus.current = false
      target?.focus()
    }
  }, [confirming])

  async function confirm() {
    if (busy) return
    await onConfirm()
    setConfirming(false)
  }

  function cancel() {
    returnFocus.current = true
    setConfirming(false)
  }

  return (
    <div ref={wrapRef} class={cls}>
      {!confirming ? (
        <IconButton
          data-remove
          icon="trash"
          label={label}
          variant="danger"
          disabled={busy}
          onClick={() => setConfirming(true)}
        />
      ) : (
        <div role="group" aria-label={label} class="flex flex-col gap-2 rounded-xl bg-surface p-2">
          <p class="text-fluid-sm text-ink">{question}</p>
          <div class="flex flex-wrap gap-2">
            <IconButton
              data-confirm-yes
              icon="trash"
              label={t('common.delete')}
              showLabel
              variant="danger"
              disabled={busy}
              onClick={() => void confirm()}
            />
            <IconButton icon="close" label={t('common.cancel')} showLabel disabled={busy} onClick={cancel} />
          </div>
        </div>
      )}
    </div>
  )
}
