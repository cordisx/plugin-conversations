import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from 'cordisx/react'
import { SendArrow } from './brand-icons.js'
import { useImeCompositionGuard } from './ime-composition.js'
import type { Copy } from './locales.js'
import { CheckGlyphIcon, CloseSmallIcon, DeleteTrashIcon, EditDraftIcon } from './message-action-icons.js'
import { dispatch, type Draft, type Entry, type Notebook, observe, removeQueued, updateQueued } from './session.js'
import './chat-queue-tray.css'

function QueueStackIcon() {
  return (
    <svg className='cx-queue-header-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3 4.5H13M3 8H11M3 11.5H8.5'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
      />
    </svg>
  )
}

function QueueSteerIcon() {
  return (
    <svg className='cx-queue-action-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3.75 12V7.25C3.75 5.87 4.87 4.75 6.25 4.75H12.25M9.5 2.25L12.5 4.75L9.5 7.25'
        stroke='currentColor'
        strokeWidth='1.55'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function QueueNoteIcon() {
  return (
    <svg className='cx-queue-meta-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M4 2.75H10L12.75 5.5V12.5C12.75 12.91 12.41 13.25 12 13.25H4C3.59 13.25 3.25 12.91 3.25 12.5V3.5C3.25 3.09 3.59 2.75 4 2.75Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path d='M5.5 7.5H10.5M5.5 10H8.75' stroke='currentColor' strokeWidth='1.25' strokeLinecap='round' />
    </svg>
  )
}

export type ChatQueueHandlers = {
  readonly onSteerQueued: (entry: Entry) => void
  readonly onSendQueued: (entry: Entry) => void
  readonly onEditQueued: (id: string, nextText: string) => void
  readonly onRemoveQueued: (id: string) => void
}

export function createChatQueueHandlers(input: {
  readonly platform: CordisXPlatform
  readonly book: Notebook | undefined
  readonly baselineTurnCount?: number
  readonly work: (run: () => Promise<void>) => Promise<void>
  readonly read: () => Promise<CordisXSessionProjection>
  readonly live: () => boolean
  readonly prepareQueuedSend?: (
    chat: CordisXSessionProjection,
    draft: Draft,
  ) => Promise<CordisXSessionProjection>
  readonly markSubmittedTurn?: (args: {
    readonly mode: 'send' | 'steer'
    readonly turnId?: string
    readonly draft: Draft
    readonly baselineTurnCount: number
  }) => void
}): ChatQueueHandlers {
  return {
    onSteerQueued: (entry: Entry) => {
      const { book } = input
      if (!book) return
      void input.work(async () => {
        const c = await input.read()
        if (!input.live()) return
        await dispatch(input.platform, book, c, entry.draft, 'steer', entry, input.live)
        if (!input.live()) return
        input.markSubmittedTurn?.({
          mode: 'steer',
          ...(book.data.receipt?.turn ? { turnId: book.data.receipt.turn } : {}),
          draft: entry.draft,
          baselineTurnCount: input.baselineTurnCount ?? c.turns.length,
        })
        const updated = await input.read()
        if (input.live()) await observe(book, updated)
      })
    },
    onSendQueued: (entry: Entry) => {
      const { book } = input
      if (!book) return
      void input.work(async () => {
        const c = await input.read()
        if (!input.live()) return
        const prepared = input.prepareQueuedSend ? await input.prepareQueuedSend(c, entry.draft) : c
        if (!input.live()) return
        await dispatch(input.platform, book, prepared, entry.draft, 'send', entry, input.live)
        if (!input.live()) return
        input.markSubmittedTurn?.({
          mode: 'send',
          ...(book.data.receipt?.turn ? { turnId: book.data.receipt.turn } : {}),
          draft: entry.draft,
          baselineTurnCount: input.baselineTurnCount ?? c.turns.length,
        })
        const updated = await input.read()
        if (input.live()) await observe(book, updated)
      })
    },
    onEditQueued: (id: string, nextText: string) => {
      const { book } = input
      if (!book) return
      void input.work(() => updateQueued(book, id, nextText))
    },
    onRemoveQueued: (id: string) => {
      const { book } = input
      if (!book) return
      void input.work(() => removeQueued(book, id))
    },
  }
}

export type ChatQueueTrayProps = {
  readonly t: Copy
  readonly queue: readonly Entry[]
  readonly running: boolean
  readonly canSteer: boolean
  readonly canSubmitTurn?: boolean
  readonly disabled: boolean
  readonly initialEditingId?: string | null
  readonly onSteerQueued: (entry: Entry) => void
  readonly onSendQueued: (entry: Entry) => void
  readonly onEditQueued: (id: string, nextText: string) => void
  readonly onRemoveQueued: (id: string) => void
}

export function ChatQueueTray({
  t,
  queue,
  running,
  canSteer,
  canSubmitTurn = true,
  disabled,
  initialEditingId = null,
  onSteerQueued,
  onSendQueued,
  onEditQueued,
  onRemoveQueued,
}: ChatQueueTrayProps) {
  const [editingId, setEditingId] = useState<string | null>(initialEditingId)
  const [editValue, setEditValue] = useState<string>(() => {
    if (!initialEditingId) return ''
    return queue.find(q => q.id === initialEditingId)?.draft.text ?? ''
  })
  const editTextareaRef = useRef<HTMLTextAreaElement>(null)
  const editIme = useImeCompositionGuard()

  useEffect(() => {
    if (editingId && !queue.some(q => q.id === editingId)) {
      setEditingId(null)
      setEditValue('')
    }
  }, [queue, editingId])

  useEffect(() => {
    if (!editingId) return
    const frame = requestAnimationFrame(() => {
      const el = editTextareaRef.current
      if (!el) return
      el.focus()
      const end = el.value.length
      el.setSelectionRange(end, end)
    })
    return () => cancelAnimationFrame(frame)
  }, [editingId])

  if (queue.length === 0) return null

  const startEdit = (entry: Entry) => {
    if (disabled) return
    setEditingId(entry.id)
    setEditValue(entry.draft.text)
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditValue('')
  }

  const commitEdit = (entry: Entry) => {
    if (disabled || !editValue.trim()) return
    if (editValue !== entry.draft.text) onEditQueued(entry.id, editValue)
    setEditingId(null)
    setEditValue('')
  }

  const handleEditKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>, entry: Entry) => {
    if (editIme.isComposingKeyDown(event)) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancelEdit()
      return
    }
    if (event.key === 'Enter' && (!event.shiftKey || event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      event.stopPropagation()
      commitEdit(entry)
    }
  }

  return (
    <div className='cx-queue-tray' role='region' aria-label={t('queue.heading')}>
      {queue.length > 1 && (
        <div className='cx-queue-header'>
          <QueueStackIcon />
          <span>{t('queue.heading')}</span>
        </div>
      )}
      <div className='cx-queue-list'>
        {queue.map(q => {
          const isEditing = editingId === q.id
          const hasNote = q.draft.note.trim().length > 0
          const noteLabel = q.draft.noteLabel ?? t('queue.note.attached')
          const tooltipText = hasNote ? `${q.draft.text}\n\n[${noteLabel}]\n${q.draft.note}` : q.draft.text
          const directActionLabel = running
            ? (canSteer ? t('queue.steer.now') : t('queue.steer.unsupported'))
            : t('queue.send.now')
          const directActionDisabled = running ? (disabled || !canSteer) : (disabled || !canSubmitTurn)
          return (
            <div
              className='cx-queue-row'
              key={q.id}
              data-queue-id={q.id}
              data-paused={q.paused ? 'true' : undefined}
              data-editing={isEditing ? 'true' : undefined}
            >
              <span className='cx-queue-leading' aria-hidden='true'>
                <span className='cx-queue-dot' data-paused={q.paused ? 'true' : undefined} />
              </span>
              <div className='cx-queue-content'>
                {isEditing
                  ? (
                    <textarea
                      ref={editTextareaRef}
                      className='cx-queue-edit-input'
                      aria-label={t('queue.edit')}
                      placeholder={t('queue.edit.placeholder')}
                      disabled={disabled}
                      maxLength={24000}
                      rows={2}
                      value={editValue}
                      onChange={e => setEditValue(e.currentTarget.value)}
                      {...editIme.textareaProps}
                      onKeyDown={e => handleEditKeyDown(e, q)}
                    />
                  )
                  : (
                    <>
                      <div className='cx-queue-preview-line'>
                        {q.paused && (
                          <span className='cx-queue-paused-cue' title={t('queue.paused')}>
                            {t('queue.paused.short')}
                          </span>
                        )}
                        <span
                          className='cx-queue-text'
                          title={tooltipText}
                          onDoubleClick={() => startEdit(q)}
                        >
                          {q.draft.text}
                        </span>
                      </div>
                      {hasNote && (
                        <span className='cx-queue-meta-cue' title={q.draft.note}>
                          <QueueNoteIcon />
                          <span>{noteLabel}</span>
                        </span>
                      )}
                    </>
                  )}
              </div>
              <div className='cx-queue-actions'>
                {isEditing
                  ? (
                    <>
                      <button
                        type='button'
                        className='cx-queue-action-btn cx-queue-action-btn-primary'
                        data-queue-action='save'
                        disabled={disabled || !editValue.trim()}
                        title={t('queue.edit.save')}
                        aria-label={t('queue.edit.save')}
                        onClick={() => commitEdit(q)}
                      >
                        <CheckGlyphIcon className='cx-queue-action-icon' />
                      </button>
                      <button
                        type='button'
                        className='cx-queue-action-btn'
                        data-queue-action='cancel'
                        title={t('queue.edit.cancel')}
                        aria-label={t('queue.edit.cancel')}
                        onClick={cancelEdit}
                      >
                        <CloseSmallIcon className='cx-queue-action-icon' />
                      </button>
                    </>
                  )
                  : (
                    <>
                      <button
                        type='button'
                        className='cx-queue-action-btn cx-queue-action-btn-primary'
                        data-queue-action={running ? 'steer' : 'send'}
                        disabled={directActionDisabled}
                        title={directActionLabel}
                        aria-label={directActionLabel}
                        onClick={() => (running ? onSteerQueued(q) : onSendQueued(q))}
                      >
                        {running ? <QueueSteerIcon /> : <SendArrow />}
                      </button>
                      <button
                        type='button'
                        className='cx-queue-action-btn'
                        data-queue-action='edit'
                        disabled={disabled}
                        title={t('queue.edit')}
                        aria-label={t('queue.edit')}
                        onClick={() => startEdit(q)}
                      >
                        <EditDraftIcon className='cx-queue-action-icon' />
                      </button>
                      <button
                        type='button'
                        className='cx-queue-action-btn cx-queue-action-btn-danger'
                        data-queue-action='remove'
                        disabled={disabled}
                        title={t('remove')}
                        aria-label={t('remove')}
                        onClick={() => onRemoveQueued(q.id)}
                      >
                        <DeleteTrashIcon className='cx-queue-action-icon' />
                      </button>
                    </>
                  )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
