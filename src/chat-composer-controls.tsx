import type { Context } from '@deepseek-ai/cordis'
import type { KeyboardEvent, RefObject } from 'cordisx/react'
import { Button } from 'cordisx/ui'
import type { CordisXPlatform, CordisXSessionProjection } from 'cordisx/contracts'
import { reconcileConversationContinuation } from './continuation.js'
import type { Copy } from './locales.js'
import { configureSessionFastMode, type FastModeControlPlatform } from './reasoning-effort.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { active, type Draft, key, type Notebook, type Ref } from './session.js'

export type FastOpState = { readonly status: 'pending' | 'unconfirmed' | 'failed'; readonly targetKey: string }

export async function reconcilePendingContinuationOnMount(input: {
  platform: CordisXPlatform
  documents: Context['documents']
  sourceBook: Notebook
  runtimeTargets: readonly RuntimeTarget[]
  t: Copy
  live: () => boolean
  setDraft: (draft: Draft) => void
  showError: (message: string) => void
}): Promise<void> {
  const { sourceBook, t } = input
  const phase = sourceBook.data.continuation?.phase
  if (phase !== 'starting' && phase !== 'unknown' && phase !== 'transferring') return
  const reconciled = await reconcileConversationContinuation({
    platform: input.platform,
    documents: input.documents,
    sourceBook,
    runtimeTargets: input.runtimeTargets,
    live: input.live,
  })
  if (!input.live()) return
  input.setDraft(sourceBook.data.draft)
  if (reconciled?.status === 'rejected') {
    input.showError(`${t('continuation.rejected')} (${reconciled.code})`)
  } else if (reconciled?.status === 'destination-draft-conflict') {
    input.showError(t('continuation.destination-draft-conflict'))
  } else if (reconciled?.status === 'settings-unconfirmed') {
    input.showError(t('continuation.settings-unconfirmed'))
  }
}

export function triggerSubmitShortcut(
  event: KeyboardEvent<HTMLElement>,
  enabled: boolean,
  submit: () => void,
): void {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.nativeEvent.isComposing && enabled) {
    event.preventDefault()
    submit()
  }
}

export function runInterruptChatTurn(input: {
  runId: string | undefined
  target: Ref
  platform: CordisXPlatform
  read: () => Promise<CordisXSessionProjection>
  work: (run: () => Promise<void>) => Promise<void>
  isAlive: () => boolean
}) {
  const { runId } = input
  if (!runId) return
  void input.work(async () => {
    const c = await input.read()
    if (!input.isAlive()) return
    if (active(c)?.id !== runId) throw Error('changed')
    const r = await input.platform.turns.control({
      session: input.target,
      turnId: runId,
      action: 'interrupt',
    })
    if (!r.ok) throw Error(r.error.code)
    await input.read()
  })
}

export function runToggleChatFastMode(input: {
  chat: CordisXSessionProjection | undefined
  nextFast: boolean
  platform: CordisXPlatform
  t: Copy
  read: () => Promise<CordisXSessionProjection>
  work: (run: () => Promise<void>) => Promise<void>
  isAlive: () => boolean
  setFastOp: (state: FastOpState | undefined) => void
  showError: (message: string) => void
}) {
  if (!input.chat) return
  const expectedModelId = input.chat.model.modelId
  const opKey = `${key(input.chat.ref)}:${expectedModelId}`
  void input.work(async () => {
    input.setFastOp({ status: 'pending', targetKey: opKey })
    try {
      const outcome = await configureSessionFastMode({
        platform: input.platform as unknown as FastModeControlPlatform,
        expectedModelId,
        fastMode: input.nextFast,
        read: input.read,
        isAlive: input.isAlive,
      })
      if (!input.isAlive()) return
      if (outcome.status === 'applied') input.setFastOp(undefined)
      else if (outcome.status === 'unconfirmed') {
        input.setFastOp({ status: 'unconfirmed', targetKey: opKey })
        input.showError(input.t('fast.unconfirmed'))
      }
    } catch (err) {
      if (input.isAlive()) input.setFastOp({ status: 'failed', targetKey: opKey })
      throw err
    }
  })
}

export function ChatComposerNotePanel({
  t,
  draft,
  busy,
  noteRef,
  onEditDraft,
  onCloseNote,
  onShortcutKeyDown,
}: {
  t: Copy
  draft: Draft
  busy: boolean
  noteRef: RefObject<HTMLTextAreaElement | null>
  onEditDraft: (next: Draft) => void
  onCloseNote: () => void
  onShortcutKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
}) {
  return (
    <div className='cx-note-panel'>
      <div className='cx-note-header'>
        <span className='cx-note-label'>{t('note')}</span>
        {!draft.note && (
          <Button
            variant='ghost'
            presentation='icon'
            className='cx-note-close'
            aria-label={t('cancel')}
            title={t('cancel')}
            onClick={onCloseNote}
          >
            <span aria-hidden='true'>×</span>
          </Button>
        )}
      </div>
      <textarea
        ref={noteRef}
        className='cx-chat-input cx-note-textarea'
        aria-label={t('note')}
        placeholder={t('note.placeholder')}
        disabled={busy}
        value={draft.note}
        maxLength={4000}
        onChange={e => onEditDraft({ ...draft, note: e.currentTarget.value })}
        onKeyDown={onShortcutKeyDown}
      />
    </div>
  )
}

export function ChatComposerRunActions({
  t,
  busy,
  canSteer,
  steerDisabled,
  onSteer,
  onStop,
}: {
  t: Copy
  busy: boolean
  canSteer: boolean
  steerDisabled: boolean
  onSteer: () => void
  onStop: () => void
}) {
  return (
    <>
      {canSteer && (
        <Button variant='secondary' disabled={steerDisabled} onClick={onSteer}>
          {t('steer')}
        </Button>
      )}
      <Button variant='secondary' disabled={busy} onClick={onStop}>
        {t('stop')}
      </Button>
    </>
  )
}
