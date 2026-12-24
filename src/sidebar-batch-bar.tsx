import type { CordisXSessionSummary } from 'cordisx/contracts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'cordisx/react'
import { Button, Icon, SearchField } from 'cordisx/ui'
import { type HostInputComponent, resolveOptionalUi } from './display-rules-controls.js'
import { resolveSessionArchiveSupport } from './local-archive.js'
import type { Copy } from './locales.js'
import { type ConversationSection, hasNativeBucketMetadata, type OrganizationState } from './organization.js'
import { OverlayPortal } from './overlay-portal.js'
import { resolveSessionControlCapabilities } from './session-menu-actions.js'
import { key, type Ref } from './session.js'
import {
  type BatchGroupMoveItem,
  collectVisibleSessionKeys,
  createEmptySidebarMultiSelect,
  pruneSidebarMultiSelect,
  rangeSelectSidebarMultiSelect,
  type SidebarMultiSelectState,
  toggleSidebarMultiSelect,
} from './sidebar-multiselect.js'
import './sidebar-batch-bar.css'

const VIEWPORT_EDGE = 8
const POPOVER_GAP = 6

export function useSidebarMultiSelect({
  sections,
  archivedOpen,
  selectedKey,
}: {
  readonly sections: readonly ConversationSection[]
  readonly archivedOpen: boolean
  readonly selectedKey?: string
}) {
  const [state, setState] = useState<SidebarMultiSelectState>(createEmptySidebarMultiSelect)

  const orderedVisibleKeys = useMemo(
    () => collectVisibleSessionKeys(sections, { expandedOnly: true }),
    [sections],
  )
  const visibleKeySig = orderedVisibleKeys.join('\0')

  const sessionsByKey = useMemo(() => {
    const map = new Map<string, CordisXSessionSummary>()
    const visit = (sec: ConversationSection) => {
      for (const s of sec.items) {
        const k = key(s.ref)
        if (!map.has(k)) map.set(k, s)
      }
      if (sec.children) {
        for (const child of sec.children) visit(child)
      }
    }
    for (const sec of sections) visit(sec)
    return map
  }, [sections])

  useEffect(() => {
    if (archivedOpen) {
      setState(prev => (prev.selectedKeys.size > 0 ? createEmptySidebarMultiSelect() : prev))
      return
    }
    const valid = new Set(orderedVisibleKeys)
    setState(prev => pruneSidebarMultiSelect(prev, valid))
  }, [archivedOpen, visibleKeySig])

  useEffect(() => {
    if (state.selectedKeys.size === 0 || typeof document === 'undefined') return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (document.querySelector('[role="dialog"], [role="menu"], [data-batch-popover]')) return
      event.preventDefault()
      setState(createEmptySidebarMultiSelect())
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [state.selectedKeys.size])

  const selectedSessions = useMemo(() => {
    if (state.selectedKeys.size === 0) return [] as CordisXSessionSummary[]
    const out: CordisXSessionSummary[] = []
    for (const k of orderedVisibleKeys) {
      if (!state.selectedKeys.has(k)) continue
      const found = sessionsByKey.get(k)
      if (found) out.push(found)
    }
    return out
  }, [orderedVisibleKeys, sessionsByKey, state.selectedKeys])

  const clear = () => {
    setState(prev => (prev.selectedKeys.size > 0 ? createEmptySidebarMultiSelect() : prev))
  }

  const handleMultiSelect = (canonical: string, mode: 'toggle' | 'range') => {
    setState(prev =>
      mode === 'toggle'
        ? toggleSidebarMultiSelect(prev, canonical)
        : rangeSelectSidebarMultiSelect(prev, canonical, orderedVisibleKeys, selectedKey)
    )
  }

  return {
    selectedKeys: state.selectedKeys,
    selectedSessions,
    hasSelection: state.selectedKeys.size > 0,
    isSelected: (canonical: string) => state.selectedKeys.has(canonical),
    handleMultiSelect,
    clear,
  }
}

function BatchPopoverInput({
  value,
  placeholder,
  maxLength,
  clearLabel,
  onChange,
}: {
  readonly value: string
  readonly placeholder: string
  readonly maxLength: number
  readonly clearLabel: string
  readonly onChange: (next: string) => void
}) {
  const HostInput = resolveOptionalUi<HostInputComponent>('Input')
  if (HostInput) {
    return (
      <HostInput
        size='small'
        aria-label={placeholder}
        placeholder={placeholder}
        maxLength={maxLength}
        value={value}
        onChange={onChange}
      />
    )
  }
  return (
    <SearchField
      aria-label={placeholder}
      placeholder={placeholder}
      maxLength={maxLength}
      value={value}
      clearable={false}
      clearLabel={clearLabel}
      onChange={onChange}
    />
  )
}

function BatchPopoverPortal({
  kind,
  label,
  anchorEl,
  onClose,
  children,
}: {
  readonly kind: 'group' | 'tag'
  readonly label: string
  readonly anchorEl: HTMLElement | null
  readonly onClose: () => void
  readonly children: React.ReactNode
}) {
  const panelRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const panel = panelRef.current
    if (!panel || !anchorEl) return
    const position = () => {
      const anchorRect = anchorEl.getBoundingClientRect()
      const panelRect = panel.getBoundingClientRect()
      const vw = window.innerWidth || document.documentElement.clientWidth
      const vh = window.innerHeight || document.documentElement.clientHeight
      const desiredLeft = anchorRect.left
      const left = Math.min(
        Math.max(VIEWPORT_EDGE, desiredLeft),
        Math.max(VIEWPORT_EDGE, vw - panelRect.width - VIEWPORT_EDGE),
      )
      const desiredBottom = vh - anchorRect.top + POPOVER_GAP
      const maxBottom = Math.max(VIEWPORT_EDGE, vh - panelRect.height - VIEWPORT_EDGE)
      panel.style.left = `${Math.round(left)}px`
      panel.style.bottom = `${Math.round(Math.min(Math.max(VIEWPORT_EDGE, desiredBottom), maxBottom))}px`
      panel.style.visibility = 'visible'
    }
    position()
    window.addEventListener('resize', position)
    return () => window.removeEventListener('resize', position)
  }, [anchorEl, kind])

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && panelRef.current?.contains(target)) return
      if (target && anchorEl?.contains(target)) return
      onClose()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
      anchorEl?.querySelector('button')?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [anchorEl, onClose])

  return (
    <OverlayPortal sourceEl={anchorEl}>
      <div
        ref={panelRef}
        className='cx-batch-popover'
        role='menu'
        aria-label={label}
        data-batch-popover={kind}
        style={{ visibility: 'hidden' }}
      >
        {children}
      </div>
    </OverlayPortal>
  )
}

export function SidebarBatchBar({
  t,
  selectedSessions,
  org,
  allTags,
  canTaskControl,
  busy,
  onClear,
  onBatchHideSessions,
  onBatchSetSessionGroup,
  onBatchCreateGroupAndMove,
  onBatchAddSessionTag,
  onBatchArchiveSessions,
}: {
  readonly t: Copy
  readonly selectedSessions: readonly CordisXSessionSummary[]
  readonly org: OrganizationState
  readonly allTags: readonly string[]
  readonly canTaskControl: boolean
  readonly busy: boolean
  readonly onClear: () => void
  readonly onBatchHideSessions?: (refs: readonly Ref[]) => void
  readonly onBatchSetSessionGroup?: (items: readonly BatchGroupMoveItem[], groupId: string | null) => void
  readonly onBatchCreateGroupAndMove?: (name: string, items: readonly BatchGroupMoveItem[]) => void
  readonly onBatchAddSessionTag?: (refs: readonly Ref[], tag: string) => void
  readonly onBatchArchiveSessions?: (sessions: readonly CordisXSessionSummary[]) => void
}) {
  const [openPopover, setOpenPopover] = useState<'group' | 'tag' | null>(null)
  const [groupDraft, setGroupDraft] = useState('')
  const [tagDraft, setTagDraft] = useState('')
  const [confirmingArchive, setConfirmingArchive] = useState(false)
  const groupBtnRef = useRef<HTMLSpanElement>(null)
  const tagBtnRef = useRef<HTMLSpanElement>(null)
  const archiveBtnRef = useRef<HTMLSpanElement>(null)

  const archiveableSessions = useMemo(
    () =>
      selectedSessions.filter(session => {
        if (session.state !== 'active') return false
        const caps = resolveSessionControlCapabilities({
          supportedCapabilities: canTaskControl ? ['tasks.control'] : [],
          session,
        })
        return resolveSessionArchiveSupport({
          session,
          controlCaps: caps,
          archivedRecord: org.archivedSessions[key(session.ref)],
        }).canArchive
      }),
    [canTaskControl, org.archivedSessions, selectedSessions],
  )

  useEffect(() => {
    setConfirmingArchive(false)
  }, [selectedSessions.length])

  useEffect(() => {
    if (!confirmingArchive || typeof document === 'undefined') return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && archiveBtnRef.current?.contains(target)) return
      setConfirmingArchive(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setConfirmingArchive(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [confirmingArchive])

  if (selectedSessions.length === 0) return null

  const moveItems: readonly BatchGroupMoveItem[] = selectedSessions.map(s => ({
    ref: s.ref,
    hasNativeBucket: hasNativeBucketMetadata(s),
  }))
  const refs = selectedSessions.map(s => s.ref)

  const closePopover = () => {
    setOpenPopover(null)
    setGroupDraft('')
    setTagDraft('')
  }

  return (
    <div
      className='cx-batch-bar'
      role='region'
      aria-label={`${t('batch.selected.prefix')} ${selectedSessions.length} ${t('batch.selected.suffix')}`}
      data-sidebar-batch-bar='true'
      data-selected-count={selectedSessions.length}
    >
      <div className='cx-batch-bar-head'>
        <span className='cx-batch-bar-count'>
          {t('batch.selected.prefix')} {selectedSessions.length} {t('batch.selected.suffix')}
        </span>
        <Button
          variant='ghost'
          presentation='icon'
          className='cx-batch-bar-clear'
          data-batch-action='clear'
          aria-label={t('batch.cancel')}
          title={t('batch.cancel')}
          onClick={() => {
            closePopover()
            setConfirmingArchive(false)
            onClear()
          }}
        >
          <Icon name='host:close' className='cx-batch-bar-icon' aria-hidden='true' />
        </Button>
      </div>

      <div className='cx-batch-bar-actions'>
        <span ref={groupBtnRef} className='cx-batch-bar-slot'>
          <Button
            variant='ghost'
            className='cx-batch-bar-btn'
            data-batch-action='group'
            aria-haspopup='menu'
            aria-expanded={openPopover === 'group'}
            disabled={busy || (!onBatchSetSessionGroup && !onBatchCreateGroupAndMove)}
            onClick={() => {
              setConfirmingArchive(false)
              setOpenPopover(curr => (curr === 'group' ? null : 'group'))
            }}
          >
            <span className='cx-batch-bar-btn-content'>
              <Icon name='host:layers' className='cx-batch-bar-icon' aria-hidden='true' />
              <span className='cx-batch-bar-label'>{t('batch.group')}</span>
            </span>
          </Button>
        </span>

        <Button
          variant='ghost'
          className='cx-batch-bar-btn'
          data-batch-action='hide'
          disabled={busy || !onBatchHideSessions}
          onClick={() => {
            closePopover()
            setConfirmingArchive(false)
            onBatchHideSessions?.(refs)
            onClear()
          }}
        >
          <span className='cx-batch-bar-btn-content'>
            <Icon name='host:eye-off' className='cx-batch-bar-icon' aria-hidden='true' />
            <span className='cx-batch-bar-label'>{t('batch.hide')}</span>
          </span>
        </Button>

        <span ref={tagBtnRef} className='cx-batch-bar-slot'>
          <Button
            variant='ghost'
            className='cx-batch-bar-btn'
            data-batch-action='tag'
            aria-haspopup='menu'
            aria-expanded={openPopover === 'tag'}
            disabled={busy || !onBatchAddSessionTag}
            onClick={() => {
              setConfirmingArchive(false)
              setOpenPopover(curr => (curr === 'tag' ? null : 'tag'))
            }}
          >
            <span className='cx-batch-bar-btn-content'>
              <Icon name='host:tags' className='cx-batch-bar-icon' aria-hidden='true' />
              <span className='cx-batch-bar-label'>{t('batch.tag')}</span>
            </span>
          </Button>
        </span>

        <span ref={archiveBtnRef} className='cx-batch-bar-slot'>
          <Button
            variant='ghost'
            className='cx-batch-bar-btn'
            data-batch-action='archive'
            data-confirming={confirmingArchive ? 'true' : undefined}
            disabled={busy || !onBatchArchiveSessions || archiveableSessions.length === 0}
            onClick={() => {
              closePopover()
              if (!confirmingArchive) {
                setConfirmingArchive(true)
                return
              }
              setConfirmingArchive(false)
              onBatchArchiveSessions?.(archiveableSessions)
              onClear()
            }}
          >
            <span className='cx-batch-bar-btn-content'>
              <Icon name='host:archive' className='cx-batch-bar-icon' aria-hidden='true' />
              <span className='cx-batch-bar-label'>
                {confirmingArchive ? t('batch.archive.confirm') : t('batch.archive')}
              </span>
            </span>
          </Button>
        </span>
      </div>

      {openPopover === 'group' && (
        <BatchPopoverPortal kind='group' label={t('batch.group')} anchorEl={groupBtnRef.current} onClose={closePopover}>
          <div className='cx-batch-popover-list'>
            {org.groups.map(group => (
              <Button
                key={group.id}
                variant='ghost'
                role='menuitem'
                className='cx-batch-popover-item'
                data-batch-group-id={group.id}
                onClick={() => {
                  onBatchSetSessionGroup?.(moveItems, group.id)
                  closePopover()
                  onClear()
                }}
              >
                <span className='cx-batch-bar-btn-content'>
                  <Icon name='host:folder' className='cx-batch-bar-icon' aria-hidden='true' />
                  <span className='cx-batch-bar-label'>{group.name}</span>
                </span>
              </Button>
            ))}
            <Button
              variant='ghost'
              role='menuitem'
              className='cx-batch-popover-item'
              data-batch-group-id='__none__'
              onClick={() => {
                onBatchSetSessionGroup?.(moveItems, null)
                closePopover()
                onClear()
              }}
            >
              <span className='cx-batch-bar-btn-content'>
                <Icon name='host:close' className='cx-batch-bar-icon' aria-hidden='true' />
                <span className='cx-batch-bar-label'>{t('batch.group.ungroup')}</span>
              </span>
            </Button>
          </div>
          {onBatchCreateGroupAndMove && (
            <>
              <div className='cx-batch-popover-sep' role='separator' />
              <form
                className='cx-batch-popover-form'
                onSubmit={event => {
                  event.preventDefault()
                  const name = groupDraft.trim()
                  if (!name) return
                  onBatchCreateGroupAndMove(name, moveItems)
                  closePopover()
                  onClear()
                }}
              >
                <div className='cx-batch-popover-input'>
                  <BatchPopoverInput
                    value={groupDraft}
                    placeholder={t('batch.group.new.placeholder')}
                    maxLength={48}
                    clearLabel={t('search.clear')}
                    onChange={setGroupDraft}
                  />
                </div>
                <Button
                  type='submit'
                  variant='primary'
                  className='cx-batch-popover-submit'
                  disabled={!groupDraft.trim()}
                >
                  {t('batch.group.new.submit')}
                </Button>
              </form>
            </>
          )}
        </BatchPopoverPortal>
      )}

      {openPopover === 'tag' && (
        <BatchPopoverPortal kind='tag' label={t('batch.tag')} anchorEl={tagBtnRef.current} onClose={closePopover}>
          {allTags.length > 0 && (
            <>
              <div className='cx-batch-popover-list'>
                {allTags.map(tag => (
                  <Button
                    key={tag}
                    variant='ghost'
                    role='menuitem'
                    className='cx-batch-popover-item'
                    data-batch-tag={tag}
                    onClick={() => {
                      onBatchAddSessionTag?.(refs, tag)
                      closePopover()
                      onClear()
                    }}
                  >
                    <span className='cx-batch-bar-btn-content'>
                      <Icon name='host:tags' className='cx-batch-bar-icon' aria-hidden='true' />
                      <span className='cx-batch-bar-label'>{tag}</span>
                    </span>
                  </Button>
                ))}
              </div>
              <div className='cx-batch-popover-sep' role='separator' />
            </>
          )}
          <form
            className='cx-batch-popover-form'
            onSubmit={event => {
              event.preventDefault()
              const tag = tagDraft.trim()
              if (!tag) {
                return
              }
              onBatchAddSessionTag?.(refs, tag)
              closePopover()
              onClear()
            }}
          >
            <div className='cx-batch-popover-input'>
              <BatchPopoverInput
                value={tagDraft}
                placeholder={t('batch.tag.placeholder')}
                maxLength={32}
                clearLabel={t('search.clear')}
                onChange={setTagDraft}
              />
            </div>
            <Button
              type='submit'
              variant='primary'
              className='cx-batch-popover-submit'
              disabled={!tagDraft.trim()}
            >
              {t('batch.tag.submit')}
            </Button>
          </form>
        </BatchPopoverPortal>
      )}
    </div>
  )
}
