import { type ComponentType, type KeyboardEvent, useEffect, useState } from 'cordisx/react'
import type { ButtonProps } from 'cordisx/ui'
import {
  formatShortcutForDisplay,
  hasSubmitShortcutConflict,
  parseKeyboardEventToShortcut,
} from './composer-submit-preferences.js'
import type { Copy } from './locales.js'

export type ComposerShortcutRecorderProps = {
  readonly t: Copy
  readonly value: string
  readonly defaultValue: string
  readonly otherShortcut: string
  readonly disabled?: boolean
  readonly label: string
  readonly testId?: string
  readonly showInlineConflictHint?: boolean
  readonly ButtonComponent?: ComponentType<ButtonProps>
  readonly onChange: (next: string) => void
  readonly onConflictChange?: (conflicting: boolean) => void
}

export function ComposerShortcutRecorder({
  t,
  value,
  defaultValue,
  otherShortcut,
  disabled = false,
  label,
  testId,
  showInlineConflictHint = false,
  ButtonComponent,
  onChange,
  onConflictChange,
}: ComposerShortcutRecorderProps) {
  const [recording, setRecording] = useState(false)
  const [localConflict, setLocalConflict] = useState(false)
  const persistedConflict = hasSubmitShortcutConflict(value, otherShortcut)
  const isConflict = localConflict || persistedConflict

  useEffect(() => {
    if (disabled && recording) setRecording(false)
  }, [disabled, recording])

  useEffect(() => {
    setLocalConflict(false)
    onConflictChange?.(hasSubmitShortcutConflict(value, otherShortcut))
  }, [value, otherShortcut, onConflictChange])

  const displayLabel = recording
    ? t('settings.submit.shortcut.record.hint')
    : value
    ? formatShortcutForDisplay(value)
    : t('settings.submit.shortcut.unset')

  const applyCandidate = (candidate: string) => {
    if (disabled) return
    if (candidate !== '' && hasSubmitShortcutConflict(candidate, otherShortcut)) {
      setLocalConflict(true)
      onConflictChange?.(true)
      return
    }
    setLocalConflict(false)
    onConflictChange?.(false)
    setRecording(false)
    if (candidate !== value) onChange(candidate)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || !recording) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setRecording(false)
      setLocalConflict(false)
      onConflictChange?.(persistedConflict)
      return
    }
    const parsed = parseKeyboardEventToShortcut(event)
    if (parsed === undefined) return
    event.preventDefault()
    event.stopPropagation()
    applyCandidate(parsed)
  }

  const renderActionButton = (
    actionLabel: string,
    actionDisabled: boolean,
    actionTestId: string | undefined,
    onClick: () => void,
  ) =>
    ButtonComponent
      ? (
        <ButtonComponent
          variant='ghost'
          className='cx-shortcut-action-btn'
          data-testid={actionTestId}
          disabled={actionDisabled}
          onClick={onClick}
        >
          {actionLabel}
        </ButtonComponent>
      )
      : (
        <button
          type='button'
          className='cx-shortcut-action-btn cx-shortcut-action-btn--fallback'
          data-testid={actionTestId}
          disabled={actionDisabled}
          onClick={onClick}
        >
          {actionLabel}
        </button>
      )

  return (
    <div
      className='cx-shortcut-recorder'
      data-testid={testId}
      data-shortcut-value={value}
      data-conflict={isConflict ? 'true' : undefined}
    >
      <div className='cx-shortcut-recorder-row'>
        <button
          type='button'
          className='cx-shortcut-key-btn'
          data-testid={testId ? `${testId}-capture` : undefined}
          data-recording={recording ? 'true' : undefined}
          data-empty={!recording && !value ? 'true' : undefined}
          data-conflict={isConflict ? 'true' : undefined}
          disabled={disabled}
          aria-label={label}
          aria-pressed={recording}
          onClick={() => {
            if (disabled) return
            setRecording(prev => !prev)
          }}
          onBlur={() => setRecording(false)}
          onKeyDown={handleKeyDown}
        >
          <kbd className='cx-shortcut-kbd'>{displayLabel}</kbd>
        </button>

        <div className='cx-shortcut-actions'>
          {renderActionButton(
            t('settings.submit.shortcut.clear'),
            disabled || !value,
            testId ? `${testId}-clear` : undefined,
            () => applyCandidate(''),
          )}
          {renderActionButton(
            t('settings.submit.shortcut.reset'),
            disabled || value === defaultValue,
            testId ? `${testId}-reset` : undefined,
            () => applyCandidate(defaultValue),
          )}
        </div>
      </div>

      {showInlineConflictHint && isConflict && (
        <p className='cx-shortcut-conflict' role='alert' data-shortcut-conflict='true'>
          {t('settings.submit.shortcut.conflict')}
        </p>
      )}
    </div>
  )
}
