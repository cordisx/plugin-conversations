import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'cordisx/react'
import type { CordisXSessionSummary } from 'cordisx/contracts'
import { Button, Icon } from 'cordisx/ui'
import { SelectedCheck } from './brand-icons.js'
import { ContextMenuSubmenu } from './context-menu-submenu.js'
import { RightDockToggleIcon } from './conversation-pane-runtime-context.js'
import type { Copy } from './locales.js'
import { normalizeCustomTitle, normalizeTag, type UserGroup } from './organization.js'
import { OverlayPortal } from './overlay-portal.js'
import { displayTitle } from './prefix.js'
import { SplitBottomIcon, SplitLeftIcon, SplitRightIcon, SplitTopIcon } from './split-pane-icons.js'
import {
  normalizeNativeSessionTitle,
  type SessionControlCapabilities,
  validateSameOriginSessionUrl,
  writeTextToClipboard,
} from './session-menu-actions.js'
import type { Ref } from './session.js'

const VIEWPORT_EDGE = 8

export type CardMenuAnchor = {
  readonly x: number
  readonly y: number
  readonly align?: 'start' | 'end'
  readonly triggerEl?: HTMLElement | null
  readonly restoreFocus?: () => void
}

type Props = {
  readonly t: Copy
  readonly session: CordisXSessionSummary
  readonly anchor: CardMenuAnchor
  readonly customTitle?: string
  readonly groups: readonly UserGroup[]
  readonly currentGroupId: string | null
  readonly hasActiveNativeBucket?: boolean
  readonly isPinned: boolean
  readonly isHiddenInSection?: boolean
  readonly isNestedChannelTask?: boolean
  readonly tags: readonly string[]
  readonly allTags: readonly string[]
  readonly canMoveUp: boolean
  readonly canMoveDown: boolean
  readonly capabilities: SessionControlCapabilities
  readonly localArchiveAction?: 'archive' | 'restore'
  readonly busy: boolean
  readonly initialMode?: 'menu' | 'tags'
  readonly resolveSessionLink?: (ref: Ref) => Promise<string | undefined>
  readonly onClose: (restoreFocus: boolean) => void
  readonly onOpenInRightDock?: () => void
  readonly onOpenInSplit?: (zone: 'left' | 'right' | 'top' | 'bottom') => void
  readonly onTogglePin?: () => void
  readonly onHideSession?: () => void
  readonly onUnhideSession?: () => void
  readonly onSetCustomTitle?: (title: string) => void
  readonly onSetGroup?: (groupId: string | null) => void
  readonly onCreateGroupAndMove?: (name: string) => void
  readonly onSetTags?: (tags: readonly string[]) => void
  readonly onMoveDelta?: (delta: -1 | 1) => void
  readonly onCopyMarkdown?: () => Promise<void> | void
  readonly onFeedback?: (message: string) => void
  readonly ariaLabel?: string
  readonly onRenameNative?: (title: string) => void
  readonly onFork?: () => void
  readonly onArchiveOrRestore?: () => void
  readonly onRequestDelete?: () => void
  readonly onError?: (error: unknown) => void
}

export function ConversationCardMenu({
  t,
  session,
  anchor,
  customTitle,
  groups,
  currentGroupId,
  hasActiveNativeBucket = false,
  isPinned,
  isHiddenInSection = false,
  isNestedChannelTask = false,
  tags,
  allTags,
  canMoveUp,
  canMoveDown,
  capabilities,
  localArchiveAction,
  busy,
  initialMode = 'menu',
  resolveSessionLink,
  onClose,
  onOpenInRightDock,
  onOpenInSplit,
  onTogglePin,
  onHideSession,
  onUnhideSession,
  onSetCustomTitle,
  onSetGroup,
  onCreateGroupAndMove,
  onSetTags,
  onMoveDelta,
  onCopyMarkdown,
  onFeedback,
  ariaLabel,
  onRenameNative,
  onFork,
  onArchiveOrRestore,
  onRequestDelete,
  onError,
}: Props) {
  const panelRef = useRef<HTMLDivElement>(null)
  const aliasInputRef = useRef<HTMLInputElement>(null)
  const nativeRenameInputRef = useRef<HTMLInputElement>(null)
  const tagInputRef = useRef<HTMLInputElement>(null)
  const newGroupInputRef = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<'menu' | 'alias' | 'native-rename' | 'groups' | 'tags'>(initialMode)
  const [activeSubmenu, setActiveSubmenu] = useState<string | null>(null)
  const [aliasDraft, setAliasDraft] = useState('')
  const [nativeTitleDraft, setNativeTitleDraft] = useState('')
  const [tagDraft, setTagDraft] = useState('')
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [safeSessionUrl, setSafeSessionUrl] = useState<string | undefined>(undefined)

  const nativeTitle = displayTitle(session.title, session.ref.remoteSessionId)
  const effectiveTitle = customTitle || nativeTitle

  useEffect(() => {
    if (!resolveSessionLink) {
      setSafeSessionUrl(undefined)
      return
    }
    let active = true
    void resolveSessionLink(session.ref)
      .then(url => {
        if (active) setSafeSessionUrl(validateSameOriginSessionUrl(url))
      })
      .catch(() => {
        if (active) setSafeSessionUrl(undefined)
      })
    return () => {
      active = false
    }
  }, [resolveSessionLink, session.ref.providerId, session.ref.remoteSessionId])

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    const position = () => {
      const rect = panel.getBoundingClientRect()
      const vw = window.innerWidth || document.documentElement.clientWidth
      const vh = window.innerHeight || document.documentElement.clientHeight
      const desiredLeft = anchor.align === 'end' ? anchor.x - rect.width : anchor.x
      const left = Math.min(
        Math.max(VIEWPORT_EDGE, desiredLeft),
        Math.max(VIEWPORT_EDGE, vw - rect.width - VIEWPORT_EDGE),
      )
      const top = Math.min(Math.max(VIEWPORT_EDGE, anchor.y), Math.max(VIEWPORT_EDGE, vh - rect.height - VIEWPORT_EDGE))
      panel.style.left = `${Math.round(left)}px`
      panel.style.top = `${Math.round(top)}px`
      panel.style.visibility = 'visible'
    }
    position()
    window.addEventListener('resize', position)
    return () => window.removeEventListener('resize', position)
  }, [anchor.x, anchor.y, anchor.align, mode, creatingGroup, tags.length, groups.length, safeSessionUrl])

  useEffect(() => {
    setActiveSubmenu(null)
  }, [mode])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (target?.closest?.('[data-context-submenu-panel="true"]')) return
      if (anchor.triggerEl?.contains(target as Node)) return
      if (panelRef.current && !panelRef.current.contains(target as Node)) {
        onClose(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        if (creatingGroup) {
          setCreatingGroup(false)
          setNewGroupName('')
        } else if (mode !== 'menu' && initialMode === 'menu') {
          setMode('menu')
        } else {
          onClose(true)
        }
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [creatingGroup, initialMode, mode, onClose])

  useEffect(() => {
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
      const first = panelRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')
      first?.focus()
    })
  }, [mode, creatingGroup])

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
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

  const submitAlias = () => {
    if (!onSetCustomTitle) return
    const clean = normalizeCustomTitle(aliasDraft)
    if (!clean) return
    onSetCustomTitle(clean === nativeTitle ? '' : clean)
    onClose(true)
  }

  const submitNativeRename = () => {
    if (!onRenameNative || busy) return
    const clean = normalizeNativeSessionTitle(nativeTitleDraft)
    if (!clean) return
    onClose(true)
    onRenameNative(clean)
  }

  const submitNewGroup = () => {
    if (!onCreateGroupAndMove) return
    const clean = newGroupName.trim()
    if (!clean) return
    onCreateGroupAndMove(clean)
    onClose(true)
  }

  const hasCwd = Boolean(session.cwd?.trim())
  const hasLinkSection = Boolean(safeSessionUrl || resolveSessionLink || onCopyMarkdown || hasCwd)
  const showRenameNative = capabilities.canRenameNative && Boolean(onRenameNative)
  const showFork = capabilities.canFork && Boolean(onFork)
  const showArchiveOrRestore = Boolean(onArchiveOrRestore) && (capabilities.canArchive || capabilities.canRestore)
  const showLocalArchiveOrRestore = !showArchiveOrRestore && Boolean(onArchiveOrRestore) && Boolean(localArchiveAction)
  const showDelete = capabilities.canDelete && Boolean(onRequestDelete)
  const hasMoveActions = !isNestedChannelTask && Boolean(onMoveDelta) && (canMoveUp || canMoveDown)
  const hasTopSection = Boolean(
    onOpenInSplit
      || onOpenInRightDock
      || (!isNestedChannelTask && onTogglePin)
      || (isHiddenInSection ? onUnhideSession : onHideSession),
  )
  const hasOrganizeSubmenu = Boolean(
    (!isNestedChannelTask && (onSetGroup || onSetTags || hasMoveActions))
      || onSetCustomTitle
      || (!isNestedChannelTask && onSetTags),
  )
  const hasNativeSubmenu = showRenameNative || showFork
  const hasBottomSection = showLocalArchiveOrRestore || showArchiveOrRestore || hasNativeSubmenu || showDelete
  const clearSubmenu = () => setActiveSubmenu(null)

  return (
    <OverlayPortal>
      <div
        ref={panelRef}
        className='cx-card-menu'
        role={mode === 'alias' || mode === 'native-rename' || mode === 'tags' ? 'dialog' : 'menu'}
        aria-label={ariaLabel ?? (mode === 'tags' ? t('card.edit.tags') : t('card.actions'))}
        onKeyDown={handleMenuKeyDown}
        onClick={event => event.stopPropagation()}
        onPointerDown={event => event.stopPropagation()}
      >
        {mode === 'menu' && (
          <>
            {onOpenInSplit && (
              <ContextMenuSubmenu
                id='split'
                activeId={activeSubmenu}
                onActiveChange={setActiveSubmenu}
                menuContainer={panelRef.current}
                icon='host:columns'
                label={t('card.split.menu')}
                actionAttr='data-card-menu-action'
                actionValue='open-split-submenu'
              >
                {(
                  [
                    ['right', 'card.split.right', SplitRightIcon],
                    ['left', 'card.split.left', SplitLeftIcon],
                    ['top', 'card.split.top', SplitTopIcon],
                    ['bottom', 'card.split.bottom', SplitBottomIcon],
                  ] as const
                ).map(([zone, labelKey, ZoneIcon]) => (
                  <button
                    key={zone}
                    type='button'
                    role='menuitem'
                    className='cx-card-menu-item'
                    data-card-menu-action={`split-${zone}`}
                    onClick={() => {
                      onOpenInSplit(zone)
                      onClose(false)
                    }}
                  >
                    <ZoneIcon className='cx-menu-icon' />
                    <span className='cx-card-menu-label'>{t(labelKey)}</span>
                  </button>
                ))}
              </ContextMenuSubmenu>
            )}
            {onOpenInRightDock && (
              <button
                type='button'
                role='menuitem'
                className='cx-card-menu-item'
                data-card-menu-action='open-in-right-dock'
                onMouseEnter={clearSubmenu}
                onClick={() => {
                  onOpenInRightDock()
                  onClose(false)
                }}
              >
                <RightDockToggleIcon className='cx-menu-icon' />
                <span className='cx-card-menu-label'>{t('card.open.right.dock')}</span>
              </button>
            )}
            {!isNestedChannelTask && onTogglePin && (
              <button
                type='button'
                role='menuitem'
                className='cx-card-menu-item'
                onMouseEnter={clearSubmenu}
                onClick={() => {
                  onTogglePin()
                  onClose(true)
                }}
              >
                <Icon name={isPinned ? 'host:pinned' : 'host:pin'} className='cx-menu-icon' aria-hidden='true' />
                <span>{isPinned ? t('card.unpin') : t('card.pin')}</span>
              </button>
            )}
            {(isHiddenInSection ? onUnhideSession : onHideSession) && (
              <button
                type='button'
                role='menuitem'
                className='cx-card-menu-item'
                data-card-menu-action={isHiddenInSection ? 'unhide-session' : 'hide-session'}
                onMouseEnter={clearSubmenu}
                onClick={() => {
                  if (isHiddenInSection) onUnhideSession?.()
                  else onHideSession?.()
                  onClose(true)
                }}
              >
                <Icon
                  name={isHiddenInSection ? 'host:eye' : 'host:eye-off'}
                  className='cx-menu-icon'
                  aria-hidden='true'
                />
                <span>{isHiddenInSection ? t('card.unhide') : t('card.hide')}</span>
              </button>
            )}

            {hasTopSection && (hasOrganizeSubmenu || hasLinkSection) && (
              <div className='cx-card-menu-sep' role='separator' />
            )}

            {hasOrganizeSubmenu && (
              <ContextMenuSubmenu
                id='organize'
                activeId={activeSubmenu}
                onActiveChange={setActiveSubmenu}
                menuContainer={panelRef.current}
                icon='host:folder'
                label={t('card.organize.menu')}
                count={tags.length > 0 ? tags.length : undefined}
                actionAttr='data-card-menu-action'
                actionValue='organize-submenu'
              >
                {!isNestedChannelTask && onSetGroup && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-card-menu-item'
                    onClick={() => {
                      clearSubmenu()
                      setMode('groups')
                    }}
                  >
                    <Icon name='host:folder' className='cx-menu-icon' aria-hidden='true' />
                    <span className='cx-card-menu-label'>{t('card.move.group')}</span>
                    <span className='cx-card-menu-chevron' aria-hidden='true'>›</span>
                  </button>
                )}
                {!isNestedChannelTask && onSetTags && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-card-menu-item'
                    onClick={() => {
                      clearSubmenu()
                      setMode('tags')
                    }}
                  >
                    <Icon name='host:tags' className='cx-menu-icon' aria-hidden='true' />
                    <span className='cx-card-menu-label'>{t('card.edit.tags')}</span>
                    {tags.length > 0 && <span className='cx-card-menu-count'>{tags.length}</span>}
                  </button>
                )}
                {onSetCustomTitle && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-card-menu-item'
                    onClick={() => {
                      clearSubmenu()
                      setAliasDraft(effectiveTitle)
                      setMode('alias')
                    }}
                  >
                    <Icon name='host:edit' className='cx-menu-icon' aria-hidden='true' />
                    <span className='cx-card-menu-label'>{t('session.rename.display')}</span>
                    <span className='cx-card-menu-chevron' aria-hidden='true'>›</span>
                  </button>
                )}
                {hasMoveActions && <div className='cx-card-menu-sep' role='separator' />}
                {!isNestedChannelTask && onMoveDelta && canMoveUp && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-card-menu-item'
                    onClick={() => {
                      onMoveDelta(-1)
                      onClose(true)
                    }}
                  >
                    <span className='cx-menu-icon cx-menu-arrow' aria-hidden='true'>↑</span>
                    <span>{t('card.move.up')}</span>
                  </button>
                )}
                {!isNestedChannelTask && onMoveDelta && canMoveDown && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-card-menu-item'
                    onClick={() => {
                      onMoveDelta(1)
                      onClose(true)
                    }}
                  >
                    <span className='cx-menu-icon cx-menu-arrow' aria-hidden='true'>↓</span>
                    <span>{t('card.move.down')}</span>
                  </button>
                )}
              </ContextMenuSubmenu>
            )}

            {hasLinkSection && (
              <ContextMenuSubmenu
                id='links'
                activeId={activeSubmenu}
                onActiveChange={setActiveSubmenu}
                menuContainer={panelRef.current}
                icon='host:link'
                label={t('session.menu.copy.section')}
                actionAttr='data-card-menu-action'
                actionValue='link-copy-submenu'
              >
                {safeSessionUrl && (
                  <a
                    role='menuitem'
                    className='cx-card-menu-item cx-card-menu-link'
                    href={safeSessionUrl}
                    target='_blank'
                    rel='noopener noreferrer'
                    onClick={() => onClose(false)}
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
                    onClick={() => {
                      onClose(true)
                      void (async () => {
                        const url = safeSessionUrl
                          ?? validateSameOriginSessionUrl(await resolveSessionLink(session.ref))
                        if (!url) throw Error('session.link.unavailable')
                        await writeTextToClipboard(url)
                        onFeedback?.(t('session.copied.link'))
                      })().catch(err => onError?.(err))
                    }}
                  >
                    <Icon name='host:link' className='cx-menu-icon' aria-hidden='true' />
                    <span className='cx-card-menu-label'>{t('session.copy.link')}</span>
                  </button>
                )}
                {onCopyMarkdown && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-card-menu-item'
                    data-card-menu-action='copy-markdown'
                    onClick={() => {
                      onClose(true)
                      void Promise.resolve(onCopyMarkdown()).catch(err => onError?.(err))
                    }}
                  >
                    <Icon name='file' className='cx-menu-icon' aria-hidden='true' />
                    <span className='cx-card-menu-label'>{t('session.copy.markdown')}</span>
                  </button>
                )}
                {hasCwd && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-card-menu-item'
                    onClick={() => {
                      onClose(true)
                      void writeTextToClipboard(session.cwd)
                        .then(() => onFeedback?.(t('session.copied.cwd')))
                        .catch(err => onError?.(err))
                    }}
                  >
                    <Icon name='folder' className='cx-menu-icon' aria-hidden='true' />
                    <span className='cx-card-menu-label'>{t('session.copy.cwd')}</span>
                  </button>
                )}
              </ContextMenuSubmenu>
            )}

            {hasBottomSection && (
              <>
                {(hasTopSection || hasOrganizeSubmenu || hasLinkSection) && (
                  <div className='cx-card-menu-sep' role='separator' />
                )}
                {showLocalArchiveOrRestore && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-card-menu-item'
                    disabled={busy}
                    onMouseEnter={clearSubmenu}
                    onClick={() => {
                      onClose(true)
                      onArchiveOrRestore?.()
                    }}
                  >
                    <Icon
                      name={localArchiveAction === 'restore' ? 'host:restore' : 'host:archive'}
                      className='cx-menu-icon'
                      aria-hidden='true'
                    />
                    <span>{localArchiveAction === 'restore' ? t('card.restore') : t('card.archive')}</span>
                  </button>
                )}
                {showArchiveOrRestore && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-card-menu-item'
                    disabled={busy}
                    onMouseEnter={clearSubmenu}
                    onClick={() => {
                      onClose(true)
                      onArchiveOrRestore?.()
                    }}
                  >
                    <Icon
                      name={capabilities.canRestore ? 'host:restore' : 'host:archive'}
                      className='cx-menu-icon'
                      aria-hidden='true'
                    />
                    <span>{capabilities.canRestore ? t('card.restore') : t('card.archive')}</span>
                  </button>
                )}
                {hasNativeSubmenu && (() => {
                  const renameNativeItem = showRenameNative
                    ? (
                      <button
                        type='button'
                        role='menuitem'
                        className='cx-card-menu-item'
                        disabled={busy}
                        onMouseEnter={showFork ? undefined : clearSubmenu}
                        onClick={() => {
                          clearSubmenu()
                          setNativeTitleDraft(nativeTitle)
                          setMode('native-rename')
                        }}
                      >
                        <Icon name='host:edit' className='cx-menu-icon' aria-hidden='true' />
                        <span className='cx-card-menu-label'>{t('session.rename.native')}</span>
                        <span className='cx-card-menu-chevron' aria-hidden='true'>›</span>
                      </button>
                    )
                    : null
                  const forkItem = showFork
                    ? (
                      <button
                        type='button'
                        role='menuitem'
                        className='cx-card-menu-item'
                        disabled={busy}
                        onMouseEnter={showRenameNative ? undefined : clearSubmenu}
                        onClick={() => {
                          onClose(true)
                          onFork?.()
                        }}
                      >
                        <Icon name='relationship' className='cx-menu-icon' aria-hidden='true' />
                        <span className='cx-card-menu-label'>{t('session.fork')}</span>
                      </button>
                    )
                    : null
                  return showRenameNative && showFork
                    ? (
                      <ContextMenuSubmenu
                        id='native'
                        activeId={activeSubmenu}
                        onActiveChange={setActiveSubmenu}
                        menuContainer={panelRef.current}
                        icon='host:settings'
                        label={t('session.menu.native.section')}
                        actionAttr='data-card-menu-action'
                        actionValue='native-submenu'
                      >
                        {renameNativeItem}
                        {forkItem}
                      </ContextMenuSubmenu>
                    )
                    : (
                      <>
                        {renameNativeItem}
                        {forkItem}
                      </>
                    )
                })()}
                {showDelete && (
                  <button
                    type='button'
                    role='menuitem'
                    className='cx-card-menu-item cx-menu-item-danger'
                    disabled={busy}
                    onMouseEnter={clearSubmenu}
                    onClick={() => {
                      onClose(false)
                      onRequestDelete?.()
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

        {mode === 'alias' && onSetCustomTitle && (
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
            {customTitle && (
              <div className='cx-tag-editor-footer'>
                <Button
                  variant='ghost'
                  onClick={() => {
                    onSetCustomTitle('')
                    onClose(true)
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
                aria-label={t('back.sessions')}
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
                onClose(true)
              }}
            >
              {(currentGroupId !== null || hasActiveNativeBucket) && (
                <Icon name='host:close' className='cx-menu-icon' aria-hidden='true' />
              )}
              <span className='cx-card-menu-label'>
                {hasActiveNativeBucket
                  ? t('card.remove.group')
                  : (currentGroupId !== null ? t('card.remove.group') : t('group.ungrouped'))}
              </span>
              {currentGroupId === null && !hasActiveNativeBucket && <SelectedCheck />}
            </button>
            {groups.map(group => (
              <button
                key={group.id}
                type='button'
                role='menuitem'
                className='cx-card-menu-item'
                onClick={() => {
                  onSetGroup(group.id)
                  onClose(true)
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
              {initialMode === 'menu' && (
                <button
                  type='button'
                  className='cx-card-menu-back'
                  aria-label={t('cancel')}
                  onClick={() => setMode('menu')}
                >
                  <Icon name='host:back' className='cx-menu-icon' aria-hidden='true' />
                </button>
              )}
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
            {allTags.some(candidate => !tags.some(tItem => tItem.toLocaleLowerCase() === candidate.toLocaleLowerCase()))
              && (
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
              <Button variant='primary' onClick={() => onClose(true)}>
                {t('tags.done')}
              </Button>
            </div>
          </div>
        )}
      </div>
    </OverlayPortal>
  )
}
