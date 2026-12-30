import type { CordisXSessionProjection } from 'cordisx/contracts'
import { useRef, useState } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import { type CardMenuAnchor, ConversationCardMenu } from './conversation-card-menu.js'
import { DeleteSessionDialog } from './delete-session-dialog.js'
import type { Copy } from './locales.js'
import type { UserGroup } from './organization.js'
import { resolveSessionDisplayTitle } from './prefix.js'
import {
  createActionCooldownGate,
  formatSessionAsMarkdown,
  type SessionControlCapabilities,
  writeTextToClipboard,
} from './session-menu-actions.js'
import type { Ref } from './session.js'

type Props = {
  readonly t: Copy
  readonly chat: CordisXSessionProjection
  readonly capabilities: SessionControlCapabilities
  readonly localArchiveAction?: 'archive' | 'restore'
  readonly customTitle?: string
  readonly groups: readonly UserGroup[]
  readonly currentGroupId: string | null
  readonly hasActiveNativeBucket?: boolean
  readonly isPinned?: boolean
  readonly isHiddenInSection?: boolean
  readonly tags: readonly string[]
  readonly allTags: readonly string[]
  readonly busy: boolean
  readonly resolveSessionLink?: (ref: Ref) => Promise<string | undefined>
  readonly onOpenInRightDock?: () => void
  readonly onTogglePin?: () => void
  readonly onHideSession?: () => void
  readonly onUnhideSession?: () => void
  readonly onSetCustomTitle?: (title: string) => void
  readonly onSetGroup?: (groupId: string | null) => void
  readonly onCreateGroupAndMove?: (name: string) => void
  readonly onSetTags?: (tags: readonly string[]) => void
  readonly onRenameNative?: (title: string) => Promise<void>
  readonly onFork?: () => Promise<void>
  readonly onArchive?: () => Promise<void>
  readonly onRestore?: () => Promise<void>
  readonly onDelete?: () => Promise<void>
  readonly onFeedback: (message: string) => void
  readonly onError: (error: unknown) => void
}

export function SessionHeaderMenu({
  t,
  chat,
  capabilities,
  localArchiveAction,
  customTitle,
  groups,
  currentGroupId,
  hasActiveNativeBucket = false,
  isPinned = false,
  isHiddenInSection = false,
  tags,
  allTags,
  busy,
  resolveSessionLink,
  onOpenInRightDock,
  onTogglePin,
  onHideSession,
  onUnhideSession,
  onSetCustomTitle,
  onSetGroup,
  onCreateGroupAndMove,
  onSetTags,
  onRenameNative,
  onFork,
  onArchive,
  onRestore,
  onDelete,
  onFeedback,
  onError,
}: Props) {
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<CardMenuAnchor | null>(null)
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const triggerWrapRef = useRef<HTMLSpanElement>(null)
  const cooldownRef = useRef(createActionCooldownGate())

  const nativeTitle = resolveSessionDisplayTitle(chat)
  const effectiveTitle = customTitle || nativeTitle

  const closeMenu = (restoreFocus: boolean) => {
    setOpen(false)
    if (restoreFocus) {
      requestAnimationFrame(() => triggerWrapRef.current?.closest('button')?.focus())
    }
  }

  const runGuardedMutation = async (action: () => Promise<void>) => {
    const outcome = await cooldownRef.current.run(action)
    if (outcome.skipped) onFeedback(t('session.action.cooldown'))
  }

  const isRestoreAction = capabilities.canRestore || (!capabilities.canArchive && localArchiveAction === 'restore')
  const archiveOrRestoreFn = isRestoreAction ? onRestore : onArchive

  return (
    <>
      <Button
        variant='ghost'
        presentation='icon'
        className='cx-header-menu-btn'
        disabled={busy}
        aria-label={t('session.menu.label')}
        title={t('session.menu.label')}
        aria-haspopup='menu'
        aria-expanded={open}
        onClick={() => {
          if (open) {
            closeMenu(true)
            return
          }
          const btn = triggerWrapRef.current?.closest('button') ?? null
          const rect = btn?.getBoundingClientRect()
          setAnchor({
            x: rect ? rect.right : 0,
            y: rect ? rect.bottom + 6 : 0,
            align: 'end',
            triggerEl: btn,
          })
          setOpen(true)
        }}
      >
        <span ref={triggerWrapRef} className='cx-inline-wrap'>
          <Icon name='host:more' className='cx-btn-icon' aria-hidden='true' />
        </span>
      </Button>

      {open && anchor && (
        <ConversationCardMenu
          t={t}
          session={chat}
          anchor={anchor}
          ariaLabel={t('session.menu.label')}
          customTitle={customTitle}
          groups={groups}
          currentGroupId={currentGroupId}
          hasActiveNativeBucket={hasActiveNativeBucket}
          isPinned={isPinned}
          isHiddenInSection={isHiddenInSection}
          tags={tags}
          allTags={allTags}
          canMoveUp={false}
          canMoveDown={false}
          capabilities={capabilities}
          localArchiveAction={localArchiveAction}
          busy={busy}
          resolveSessionLink={resolveSessionLink}
          onClose={closeMenu}
          onOpenInRightDock={onOpenInRightDock}
          onTogglePin={onTogglePin}
          onHideSession={onHideSession}
          onUnhideSession={onUnhideSession}
          onSetCustomTitle={onSetCustomTitle}
          onSetGroup={onSetGroup}
          onCreateGroupAndMove={onCreateGroupAndMove}
          onSetTags={onSetTags}
          onCopyMarkdown={async () => {
            await writeTextToClipboard(formatSessionAsMarkdown(chat, customTitle))
            onFeedback(t('session.copied.markdown'))
          }}
          onRenameNative={onRenameNative
            ? nextTitle => void runGuardedMutation(() => onRenameNative(nextTitle))
            : undefined}
          onFork={onFork ? () => void runGuardedMutation(onFork) : undefined}
          onArchiveOrRestore={archiveOrRestoreFn
            ? () => void runGuardedMutation(archiveOrRestoreFn)
            : undefined}
          onRequestDelete={onDelete ? () => setConfirmDeleteOpen(true) : undefined}
          onFeedback={onFeedback}
          onError={onError}
        />
      )}

      <DeleteSessionDialog
        t={t}
        open={confirmDeleteOpen}
        sessionRef={chat.ref}
        displayName={effectiveTitle}
        nativeTitle={nativeTitle}
        busy={busy}
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={async () => {
          if (onDelete) await runGuardedMutation(onDelete)
        }}
      />
    </>
  )
}
