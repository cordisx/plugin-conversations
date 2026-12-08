import type { CordisXSessionProjection } from 'cordisx/contracts'
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import { SelectedCheck } from './brand-icons.js'
import { DeleteSessionDialog } from './delete-session-dialog.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import { normalizeCustomTitle, normalizeTag, type UserGroup } from './organization.js'
import { displayTitle } from './prefix.js'
import {
  createActionCooldownGate,
  formatSessionAsMarkdown,
  normalizeNativeSessionTitle,
  type SessionControlCapabilities,
  validateSameOriginSessionUrl,
  writeTextToClipboard,
} from './session-menu-actions.js'
import type { Ref } from './session.js'

type Props = {
  readonly t: Copy
  readonly chat: CordisXSessionProjection
  readonly capabilities: SessionControlCapabilities
  readonly customTitle?: string
  readonly groups: readonly UserGroup[]
  readonly currentGroupId: string | null
  readonly isPinned: boolean
  readonly tags: readonly string[]
  readonly allTags: readonly string[]
  readonly busy: boolean
  readonly resolveSessionLink?: (ref: Ref) => Promise<string | undefined>
  readonly onTogglePin?: () => void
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
  customTitle,
  groups,
  currentGroupId,
  isPinned,
  tags,
  allTags,
  busy,
  resolveSessionLink,
  onTogglePin,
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
  const [mode, setMode] = useState<'menu' | 'alias' | 'native-rename' | 'groups' | 'tags'>('menu')
  const [aliasDraft, setAliasDraft] = useState('')
  const [nativeTitleDraft, setNativeTitleDraft] = useState('')
  const [tagDraft, setTagDraft] = useState('')
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [safeSessionUrl, setSafeSessionUrl] = useState<string | undefined>(undefined)
  const triggerWrapRef = useRef<HTMLSpanElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const aliasInputRef = useRef<HTMLInputElement>(null)
  const nativeRenameInputRef = useRef<HTMLInputElement>(null)
  const tagInputRef = useRef<HTMLInputElement>(null)
  const newGroupInputRef = useRef<HTMLInputElement>(null)
  const cooldownRef = useRef(createActionCooldownGate())

  const nativeTitle = displayTitle(chat.title, chat.ref.remoteSessionId)
  const effectiveTitle = customTitle || nativeTitle

  const closeMenu = (restoreFocus: boolean) => {
    setOpen(false)
    setMode('menu')
    setCreatingGroup(false)
    setNewGroupName('')
    setTagDraft('')
    if (restoreFocus) {
      requestAnimationFrame(() => triggerWrapRef.current?.closest('button')?.focus())
    }
  }

  useEffect(() => {
    if (!open || !resolveSessionLink) {
      setSafeSessionUrl(undefined)
      return
    }
    let active = true
    void resolveSessionLink(chat.ref)
      .then(url => {
        if (!active) return
        setSafeSessionUrl(validateSameOriginSessionUrl(url))
      })
      .catch(() => {
        if (active) setSafeSessionUrl(undefined)
      })
    return () => {
      active = false
    }
  }, [open, resolveSessionLink, chat.ref.providerId, chat.ref.remoteSessionId])

  useEffect(() => {
    if (!open) return
    if (mode === 'alias') {
      requestAnimationFrame(() => aliasInputRef.current?.focus())
      return
    }
    if (mode === 'native-rename') {
      requestAnimationFrame(() => nativeRenameInputRef.current?.focus())
      return
    }
    if (mode === 'tags') {
      requestAnimationFrame(() => tagInputRef.current?.focus())
      return
    }
    if (creatingGroup) {
      requestAnimationFrame(() => newGroupInputRef.current?.focus())
      return
    }
    requestAnimationFrame(() => {
      panelRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus()
    })
  }, [open, mode, creatingGroup])

  const handlePanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (creatingGroup) {
        setCreatingGroup(false)
        setNewGroupName('')
      } else if (mode !== 'menu') {
        setMode('menu')
      } else {
        closeMenu(true)
      }
      return
    }
    if (mode === 'alias' || mode === 'native-rename' || mode === 'tags' || creatingGroup) return
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'),
    )
    if (!items.length) return
    event.preventDefault()
    const current = items.indexOf(document.activeElement as HTMLElement)
    const next = event.key === 'Home'
      ? 0
      : event.key === 'End'
      ? items.length - 1
      : event.key === 'ArrowDown'
      ? (current + 1) % items.length
      : (current - 1 + items.length) % items.length
    items[next]?.focus()
  }

  const runGuardedMutation = async (action: () => Promise<void>) => {
    const outcome = await cooldownRef.current.run(action)
    if (outcome.skipped) onFeedback(t('session.action.cooldown'))
  }

  const runCopy = async (
    work: () => Promise<string | undefined>,
    successKey: Parameters<Copy>[0],
    emptyKey?: Parameters<Copy>[0],
  ) => {
    closeMenu(true)
    try {
      const value = await work()
      if (!value) {
        if (emptyKey) onError(Error(emptyKey))
        return
      }
      await writeTextToClipboard(value)
      onFeedback(t(successKey))
    } catch (error) {
      onError(error)
    }
  }

  const submitAlias = () => {
    if (!onSetCustomTitle) return
    const clean = normalizeCustomTitle(aliasDraft)
    if (!clean) return
    onSetCustomTitle(clean === nativeTitle ? '' : clean)
    closeMenu(true)
  }

  const submitNativeRename = () => {
    if (!onRenameNative || busy) return
    const clean = normalizeNativeSessionTitle(nativeTitleDraft)
    if (!clean) return
    closeMenu(true)
    void runGuardedMutation(() => onRenameNative(clean))
  }

  const addTag = (raw: string) => {
    if (!onSetTags) return
    const clean = normalizeTag(raw)
    if (!clean) return
    if (tags.some(item => item.toLocaleLowerCase() === clean.toLocaleLowerCase())) {
      setTagDraft('')
      return
    }
    onSetTags([...tags, clean])
    setTagDraft('')
  }

  const toggleTag = (tag: string) => {
    if (!onSetTags) return
    const lower = tag.toLocaleLowerCase()
    const exists = tags.some(item => item.toLocaleLowerCase() === lower)
    onSetTags(exists ? tags.filter(item => item.toLocaleLowerCase() !== lower) : [...tags, tag])
  }

  const submitNewGroup = () => {
    if (!onCreateGroupAndMove) return
    const clean = newGroupName.trim()
    if (!clean) return
    onCreateGroupAndMove(clean)
    closeMenu(true)
  }

  const hasOrgSection = Boolean(onSetCustomTitle || onTogglePin || onSetGroup || onSetTags)
  const hasCwd = Boolean(chat.cwd?.trim())
  const showRenameNative = capabilities.canRenameNative && Boolean(onRenameNative)
  const showFork = capabilities.canFork && Boolean(onFork)
  const showArchive = capabilities.canArchive && Boolean(onArchive)
  const showRestore = capabilities.canRestore && Boolean(onRestore)
  const showDelete = capabilities.canDelete && Boolean(onDelete)
  const hasNativeSection = showRenameNative || showFork || showArchive || showRestore || showDelete

  return (
    <>
      <ComposerPopover
        open={open}
        onOpenChange={next => {
          if (next) {
            setMode('menu')
            setOpen(true)
          } else {
            closeMenu(false)
          }
        }}
        placement='bottom'
        align='end'
        role={mode === 'alias' || mode === 'native-rename' || mode === 'tags' ? 'dialog' : 'menu'}
        aria-label={t('session.menu.label')}
        className='cx-composer-menu cx-session-header-menu'
        trigger={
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
              if (open) closeMenu(true)
              else {
                setMode('menu')
                setOpen(true)
              }
            }}
          >
            <span ref={triggerWrapRef} className='cx-inline-wrap'>
              <Icon name='host:more' className='cx-btn-icon' aria-hidden='true' />
            </span>
          </Button>
        }
        content={
          <div ref={panelRef} className='cx-session-header-menu-body' onKeyDown={handlePanelKeyDown}>
            {mode === 'menu' && (
              <>
                {hasOrgSection && (
                  <>
                    <div className='cx-menu-section-label'>{t('session.menu.view.section')}</div>
                    {onSetCustomTitle && (
                      <button
                        type='button'
                        role='menuitem'
                        className='cx-card-menu-item'
                        onClick={() => {
                          setAliasDraft(effectiveTitle)
                          setMode('alias')
                        }}
                      >
                        <Icon name='host:edit' className='cx-menu-icon' aria-hidden='true' />
                        <span className='cx-card-menu-label'>{t('session.rename.display')}</span>
                        <span className='cx-card-menu-chevron' aria-hidden='true'>›</span>
                      </button>
                    )}
                    {onTogglePin && (
                      <button
                        type='button'
                        role='menuitem'
                        className='cx-card-menu-item'
                        onClick={() => {
                          onTogglePin()
                          closeMenu(true)
                        }}
                      >
                        <Icon
                          name={isPinned ? 'host:pinned' : 'host:pin'}
                          className='cx-menu-icon'
                          aria-hidden='true'
                        />
                        <span>{isPinned ? t('card.unpin') : t('card.pin')}</span>
                      </button>
                    )}
                    {onSetGroup && (
                      <button
                        type='button'
                        role='menuitem'
                        className='cx-card-menu-item'
                        onClick={() => setMode('groups')}
                      >
                        <Icon name='host:folder' className='cx-menu-icon' aria-hidden='true' />
                        <span className='cx-card-menu-label'>{t('card.move.group')}</span>
                        <span className='cx-card-menu-chevron' aria-hidden='true'>›</span>
                      </button>
                    )}
                    {onSetTags && (
                      <button
                        type='button'
                        role='menuitem'
                        className='cx-card-menu-item'
                        onClick={() => setMode('tags')}
                      >
                        <Icon name='host:tags' className='cx-menu-icon' aria-hidden='true' />
                        <span className='cx-card-menu-label'>{t('card.edit.tags')}</span>
                        {tags.length > 0 && <span className='cx-card-menu-count'>{tags.length}</span>}
                      </button>
                    )}
                    <div className='cx-card-menu-sep' role='separator' />
                  </>
                )}

                <div className='cx-menu-section-label'>{t('session.menu.copy.section')}</div>
                {safeSessionUrl && (
                  <a
                    role='menuitem'
                    className='cx-card-menu-item cx-card-menu-link'
                    href={safeSessionUrl}
                    target='_blank'
                    rel='noopener noreferrer'
                    onClick={() => closeMenu(false)}
                  >
                    <Icon name='host:link' className='cx-menu-icon' aria-hidden='true' />
                    <span className='cx-card-menu-label'>{t('session.open.new.tab')}</span>
                  </a>
                )}
                {resolveSessionLink && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-card-menu-item'
                    onClick={() =>
                      void runCopy(
                        async () => {
                          if (safeSessionUrl) return safeSessionUrl
                          const resolved = await resolveSessionLink(chat.ref)
                          return validateSameOriginSessionUrl(resolved)
                        },
                        'session.copied.link',
                        'session.link.unavailable',
                      )}
                  >
                    <Icon name='host:link' className='cx-menu-icon' aria-hidden='true' />
                    <span className='cx-card-menu-label'>{t('session.copy.link')}</span>
                  </button>
                )}
                <button
                  type='button'
                  role='menuitem'
                  className='cx-card-menu-item'
                  onClick={() =>
                    void runCopy(
                      async () => formatSessionAsMarkdown(chat, customTitle),
                      'session.copied.markdown',
                    )}
                >
                  <Icon name='file' className='cx-menu-icon' aria-hidden='true' />
                  <span className='cx-card-menu-label'>{t('session.copy.markdown')}</span>
                </button>
                {hasCwd && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-card-menu-item'
                    onClick={() => void runCopy(async () => chat.cwd, 'session.copied.cwd')}
                  >
                    <Icon name='folder' className='cx-menu-icon' aria-hidden='true' />
                    <span className='cx-card-menu-label'>{t('session.copy.cwd')}</span>
                  </button>
                )}

                {hasNativeSection && (
                  <>
                    <div className='cx-card-menu-sep' role='separator' />
                    <div className='cx-menu-section-label'>{t('session.menu.native.section')}</div>
                    {showRenameNative && (
                      <button
                        type='button'
                        role='menuitem'
                        className='cx-card-menu-item'
                        disabled={busy}
                        onClick={() => {
                          setNativeTitleDraft(nativeTitle)
                          setMode('native-rename')
                        }}
                      >
                        <Icon name='host:edit' className='cx-menu-icon' aria-hidden='true' />
                        <span className='cx-card-menu-label'>{t('session.rename.native')}</span>
                        <span className='cx-card-menu-chevron' aria-hidden='true'>›</span>
                      </button>
                    )}
                    {showFork && (
                      <button
                        type='button'
                        role='menuitem'
                        className='cx-card-menu-item'
                        disabled={busy}
                        onClick={() => {
                          closeMenu(true)
                          if (onFork) void runGuardedMutation(onFork)
                        }}
                      >
                        <Icon name='relationship' className='cx-menu-icon' aria-hidden='true' />
                        <span className='cx-card-menu-label'>{t('session.fork')}</span>
                      </button>
                    )}
                    {showArchive && (
                      <button
                        type='button'
                        role='menuitem'
                        className='cx-card-menu-item'
                        disabled={busy}
                        onClick={() => {
                          closeMenu(true)
                          if (onArchive) void runGuardedMutation(onArchive)
                        }}
                      >
                        <Icon name='host:archive' className='cx-menu-icon' aria-hidden='true' />
                        <span className='cx-card-menu-label'>{t('card.archive')}</span>
                      </button>
                    )}
                    {showRestore && (
                      <button
                        type='button'
                        role='menuitem'
                        className='cx-card-menu-item'
                        disabled={busy}
                        onClick={() => {
                          closeMenu(true)
                          if (onRestore) void runGuardedMutation(onRestore)
                        }}
                      >
                        <Icon name='host:restore' className='cx-menu-icon' aria-hidden='true' />
                        <span className='cx-card-menu-label'>{t('card.restore')}</span>
                      </button>
                    )}
                    {showDelete && (
                      <button
                        type='button'
                        role='menuitem'
                        className='cx-card-menu-item cx-menu-item-danger'
                        disabled={busy}
                        onClick={() => {
                          closeMenu(false)
                          setConfirmDeleteOpen(true)
                        }}
                      >
                        <Icon name='host:delete' className='cx-menu-icon' aria-hidden='true' />
                        <span className='cx-card-menu-label'>{t('session.delete')}</span>
                      </button>
                    )}
                  </>
                )}
              </>
            )}

            {mode === 'alias' && (
              <div className='cx-tag-editor'>
                <div className='cx-card-menu-subhead'>
                  <button
                    type='button'
                    className='cx-card-menu-back'
                    aria-label={t('cancel')}
                    onClick={() => setMode('menu')}
                  >
                    <Icon name='host:back' className='cx-menu-icon' aria-hidden='true' />
                  </button>
                  <span className='cx-card-menu-subtitle'>{t('session.rename.display')}</span>
                </div>
                <p className='cx-menu-section-hint'>{t('session.rename.hint')}</p>
                <div className='cx-menu-inline-form'>
                  <input
                    ref={aliasInputRef}
                    className='cx-inline-text-input'
                    aria-label={t('session.rename.display')}
                    placeholder={t('session.rename.placeholder')}
                    maxLength={80}
                    value={aliasDraft}
                    onChange={e => setAliasDraft(e.currentTarget.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        submitAlias()
                      }
                    }}
                  />
                  <Button variant='primary' disabled={!normalizeCustomTitle(aliasDraft)} onClick={submitAlias}>
                    {t('group.save')}
                  </Button>
                </div>
                {customTitle && onSetCustomTitle && (
                  <div className='cx-tag-editor-footer'>
                    <Button
                      variant='ghost'
                      onClick={() => {
                        onSetCustomTitle('')
                        closeMenu(true)
                      }}
                    >
                      {t('session.rename.reset')}
                    </Button>
                  </div>
                )}
              </div>
            )}

            {mode === 'native-rename' && showRenameNative && (
              <div className='cx-tag-editor'>
                <div className='cx-card-menu-subhead'>
                  <button
                    type='button'
                    className='cx-card-menu-back'
                    aria-label={t('cancel')}
                    onClick={() => setMode('menu')}
                  >
                    <Icon name='host:back' className='cx-menu-icon' aria-hidden='true' />
                  </button>
                  <span className='cx-card-menu-subtitle'>{t('session.rename.native')}</span>
                </div>
                <p className='cx-menu-section-hint'>{t('session.rename.native.hint')}</p>
                {customTitle && <p className='cx-menu-section-hint'>{t('session.rename.native.alias.note')}</p>}
                <div className='cx-menu-inline-form'>
                  <input
                    ref={nativeRenameInputRef}
                    className='cx-inline-text-input'
                    aria-label={t('session.rename.native')}
                    placeholder={t('session.rename.native.placeholder')}
                    maxLength={120}
                    disabled={busy}
                    value={nativeTitleDraft}
                    onChange={e => setNativeTitleDraft(e.currentTarget.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        submitNativeRename()
                      }
                    }}
                  />
                  <Button
                    variant='primary'
                    disabled={busy || !normalizeNativeSessionTitle(nativeTitleDraft)}
                    onClick={submitNativeRename}
                  >
                    {t('group.save')}
                  </Button>
                </div>
              </div>
            )}

            {mode === 'groups' && onSetGroup && (
              <>
                <div className='cx-card-menu-subhead'>
                  <button
                    type='button'
                    className='cx-card-menu-back'
                    aria-label={t('cancel')}
                    onClick={() => {
                      setCreatingGroup(false)
                      setMode('menu')
                    }}
                  >
                    <Icon name='host:back' className='cx-menu-icon' aria-hidden='true' />
                  </button>
                  <span className='cx-card-menu-subtitle'>{t('card.move.group')}</span>
                </div>
                <button
                  type='button'
                  role='menuitem'
                  className='cx-card-menu-item'
                  onClick={() => {
                    onSetGroup(null)
                    closeMenu(true)
                  }}
                >
                  {currentGroupId !== null && <Icon name='host:close' className='cx-menu-icon' aria-hidden='true' />}
                  <span className='cx-card-menu-label'>
                    {currentGroupId !== null ? t('card.remove.group') : t('group.ungrouped')}
                  </span>
                  {currentGroupId === null && <SelectedCheck />}
                </button>
                {groups.map(group => (
                  <button
                    key={group.id}
                    type='button'
                    role='menuitem'
                    className='cx-card-menu-item'
                    onClick={() => {
                      onSetGroup(group.id)
                      closeMenu(true)
                    }}
                  >
                    <Icon name='host:folder' className='cx-menu-icon' aria-hidden='true' />
                    <span className='cx-card-menu-label'>{group.name}</span>
                    {currentGroupId === group.id && <SelectedCheck />}
                  </button>
                ))}
                {onCreateGroupAndMove && (
                  <>
                    <div className='cx-card-menu-sep' role='separator' />
                    {creatingGroup
                      ? (
                        <div className='cx-menu-inline-form'>
                          <input
                            ref={newGroupInputRef}
                            className='cx-inline-text-input'
                            aria-label={t('group.name.placeholder')}
                            placeholder={t('group.name.placeholder')}
                            maxLength={48}
                            value={newGroupName}
                            onChange={e => setNewGroupName(e.currentTarget.value)}
                            onKeyDown={e => {
                              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                e.preventDefault()
                                submitNewGroup()
                              }
                            }}
                          />
                          <Button variant='primary' disabled={!newGroupName.trim()} onClick={submitNewGroup}>
                            {t('group.create.confirm')}
                          </Button>
                        </div>
                      )
                      : (
                        <button
                          type='button'
                          role='menuitem'
                          className='cx-card-menu-item'
                          onClick={() => setCreatingGroup(true)}
                        >
                          <Icon name='host:new' className='cx-menu-icon' aria-hidden='true' />
                          <span>{t('group.new')}</span>
                        </button>
                      )}
                  </>
                )}
              </>
            )}

            {mode === 'tags' && onSetTags && (
              <div className='cx-tag-editor'>
                <div className='cx-card-menu-subhead'>
                  <button
                    type='button'
                    className='cx-card-menu-back'
                    aria-label={t('cancel')}
                    onClick={() => setMode('menu')}
                  >
                    <Icon name='host:back' className='cx-menu-icon' aria-hidden='true' />
                  </button>
                  <span className='cx-card-menu-subtitle'>{t('card.edit.tags')}</span>
                </div>
                <div className='cx-tag-chip-list'>
                  {tags.length === 0
                    ? <span className='cx-tag-empty'>{t('tags.empty')}</span>
                    : tags.map(tag => (
                      <span key={tag} className='cx-tag-chip'>
                        <span>{tag}</span>
                        <button
                          type='button'
                          className='cx-tag-chip-remove'
                          aria-label={`${t('tags.remove')}: ${tag}`}
                          onClick={() => toggleTag(tag)}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                </div>
                <div className='cx-menu-inline-form'>
                  <input
                    ref={tagInputRef}
                    className='cx-inline-text-input'
                    aria-label={t('tags.heading')}
                    placeholder={t('tags.placeholder')}
                    maxLength={32}
                    value={tagDraft}
                    onChange={e => setTagDraft(e.currentTarget.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        addTag(tagDraft)
                      }
                    }}
                  />
                  <Button variant='secondary' disabled={!normalizeTag(tagDraft)} onClick={() => addTag(tagDraft)}>
                    {t('tags.add')}
                  </Button>
                </div>
                {allTags.some(
                  candidate => !tags.some(tItem => tItem.toLocaleLowerCase() === candidate.toLocaleLowerCase()),
                ) && (
                  <div className='cx-tag-suggestions'>
                    <span className='cx-tag-suggestions-label'>{t('tags.existing')}</span>
                    <div className='cx-tag-chip-list'>
                      {allTags
                        .filter(candidate =>
                          !tags.some(tItem => tItem.toLocaleLowerCase() === candidate.toLocaleLowerCase())
                        )
                        .map(tag => (
                          <button
                            key={tag}
                            type='button'
                            className='cx-tag-suggestion-btn'
                            onClick={() => toggleTag(tag)}
                          >
                            + {tag}
                          </button>
                        ))}
                    </div>
                  </div>
                )}
                <div className='cx-tag-editor-footer'>
                  <Button variant='primary' onClick={() => closeMenu(true)}>
                    {t('tags.done')}
                  </Button>
                </div>
              </div>
            )}
          </div>
        }
      />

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
