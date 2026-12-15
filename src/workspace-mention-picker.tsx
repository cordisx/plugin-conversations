import { type KeyboardEvent, useEffect, useRef } from 'cordisx/react'
import { HostLoadingState } from './host-loading-state.js'
import type { Copy } from './locales.js'
import { CloseSmallIcon } from './message-action-icons.js'
import type { WorkspaceMentionsController } from './use-workspace-mentions.js'
import {
  canonicalMentionPath,
  formatMentionChipLabel,
  resolveMentionPickerKeyAction,
  splitMentionDisplayPath,
  type WorkspaceFileReference,
} from './workspace-mentions.js'
import './workspace-mention-picker.css'

export {
  resolveSessionMentionWorkspace,
  useSessionWorkspaceMentions,
  useWorkspaceMentions,
  type WorkspaceMentionPickerMode,
  type WorkspaceMentionsController,
} from './use-workspace-mentions.js'

function FileGlyph({ className }: { readonly className: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M4 2.25H9.25L12.5 5.5V13C12.5 13.41 12.16 13.75 11.75 13.75H4.25C3.84 13.75 3.5 13.41 3.5 13V3C3.5 2.59 3.84 2.25 4.25 2.25Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path d='M9 2.5V5.75H12.25' stroke='currentColor' strokeWidth='1.35' strokeLinejoin='round' />
    </svg>
  )
}

function FolderGlyph({ className }: { readonly className: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.25 4.25C2.25 3.7 2.7 3.25 3.25 3.25H6.15L7.45 4.75H12.75C13.3 4.75 13.75 5.2 13.75 5.75V11.75C13.75 12.3 13.3 12.75 12.75 12.75H3.25C2.7 12.75 2.25 12.3 2.25 11.75V4.25Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function workspaceBasename(cwd: string | undefined): string {
  const normalized = (cwd ?? '').trim().replace(/\\/gu, '/').replace(/\/+$/u, '')
  if (!normalized) return ''
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(idx + 1) || normalized : normalized
}

/** Immutable collapsed file & folder reference chips rendered inside the composer. */
export function WorkspaceMentionChips({
  t,
  references,
  disabled = false,
  onRemove,
}: {
  readonly t: Copy
  readonly references: readonly WorkspaceFileReference[]
  readonly disabled?: boolean
  readonly onRemove: (path: string) => void
}) {
  if (references.length === 0) return null
  return (
    <div
      className='cx-mention-chips-bar'
      role='list'
      aria-label={t('mentions.chips.label')}
      contentEditable={false}
      suppressContentEditableWarning
    >
      {references.map(ref => {
        const label = formatMentionChipLabel(ref)
        const kindLabel = t(ref.kind === 'directory' ? 'mentions.kind.directory' : 'mentions.kind.file')
        return (
          <div
            key={canonicalMentionPath(ref)}
            className='cx-mention-chip'
            role='listitem'
            data-kind={ref.kind}
            data-mention-path={ref.path}
            title={ref.path}
            contentEditable={false}
            suppressContentEditableWarning
          >
            {ref.kind === 'directory'
              ? <FolderGlyph className='cx-mention-chip-icon' />
              : <FileGlyph className='cx-mention-chip-icon' />}
            <span className='cx-mention-chip-label'>{label}</span>
            <button
              type='button'
              className='cx-mention-chip-remove'
              disabled={disabled}
              aria-label={`${t('mentions.remove')} ${kindLabel}: ${label}`}
              title={`${t('mentions.remove')} (${ref.path})`}
              onClick={event => {
                event.stopPropagation()
                onRemove(ref.path)
              }}
            >
              <CloseSmallIcon className='cx-mention-chip-remove-icon' />
            </button>
          </div>
        )
      })}
    </div>
  )
}

/** Floating `@` autocomplete and `+` workspace browse popover above the composer. */
export function WorkspaceMentionPopover({
  t,
  controller,
}: {
  readonly t: Copy
  readonly controller: WorkspaceMentionsController
}) {
  const popoverRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const open = controller.mode !== 'closed'

  useEffect(() => {
    if (!open) return
    if (controller.mode === 'browse') requestAnimationFrame(() => searchInputRef.current?.focus())
    const onPointerDown = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node | null)) {
        controller.closePopover(false)
      }
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open, controller.mode])

  if (!open) return null

  const addedKeys = new Set(controller.references.map(canonicalMentionPath))
  const cwdLabel = workspaceBasename(controller.cwd)

  const handleBrowseKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const action = resolveMentionPickerKeyAction({
      key: event.key,
      count: controller.entries.length,
      highlightedIndex: controller.highlightedIndex,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      isComposing: event.nativeEvent.isComposing,
    })
    if (!action) return
    event.preventDefault()
    if (action.type === 'highlight') controller.setHighlightedIndex(action.index)
    else if (action.type === 'select' && controller.entries[action.index]) {
      controller.selectEntry(controller.entries[action.index]!)
    } else if (action.type === 'close') {
      controller.closePopover(true)
    }
  }

  return (
    <div
      ref={popoverRef}
      className='cx-mention-popover'
      role='dialog'
      aria-label={t('mentions.popover.label')}
      data-mention-mode={controller.mode}
    >
      <div className='cx-mention-popover-header'>
        {controller.mode === 'browse'
          ? (
            <div className='cx-mention-search-wrap'>
              <input
                ref={searchInputRef}
                type='search'
                className='cx-mention-search-input'
                aria-label={t('mentions.search.label')}
                placeholder={t('mentions.search.placeholder')}
                value={controller.query}
                onChange={e => controller.setBrowseQuery(e.currentTarget.value)}
                onKeyDown={handleBrowseKeyDown}
              />
              {controller.query && (
                <button
                  type='button'
                  className='cx-mention-search-clear'
                  aria-label={t('mentions.search.clear')}
                  title={t('mentions.search.clear')}
                  onClick={() => {
                    controller.setBrowseQuery('')
                    searchInputRef.current?.focus()
                  }}
                >
                  <CloseSmallIcon className='cx-mention-chip-remove-icon' />
                </button>
              )}
            </div>
          )
          : (
            <span className='cx-mention-at-badge'>
              <span className='cx-mention-at-query'>@{controller.query}</span>
            </span>
          )}
        {cwdLabel && <span className='cx-mention-cwd-pill' title={controller.cwd}>{cwdLabel}</span>}
      </div>

      <div className='cx-mention-list' role='listbox' aria-label={t('mentions.popover.label')}>
        {controller.loading && controller.entries.length === 0
          ? (
            <HostLoadingState
              variant='inline'
              size='sm'
              label={t('mentions.loading')}
              delayed
              className='cx-mention-state'
              fallback={<div className='cx-mention-state' role='status'>{t('mentions.loading')}</div>}
            />
          )
          : controller.errorReason === 'unsupported'
          ? <div className='cx-mention-state' role='status'>{t('mentions.unavailable')}</div>
          : controller.errorReason === 'failed'
          ? <div className='cx-mention-state' role='status'>{t('mentions.error')}</div>
          : controller.entries.length === 0
          ? <div className='cx-mention-state' role='status'>{t('mentions.empty')}</div>
          : controller.entries.map((entry, idx) => {
            const isHighlighted = idx === controller.highlightedIndex
            const isAdded = addedKeys.has(canonicalMentionPath(entry))
            const { primary, parent } = splitMentionDisplayPath(entry)
            return (
              <button
                key={canonicalMentionPath(entry)}
                type='button'
                role='option'
                aria-selected={isHighlighted}
                className='cx-mention-option'
                data-kind={entry.kind}
                data-highlighted={isHighlighted ? 'true' : undefined}
                title={entry.path}
                onMouseEnter={() => controller.setHighlightedIndex(idx)}
                onMouseDown={event => {
                  if (controller.mode === 'at') event.preventDefault()
                }}
                onClick={() => controller.selectEntry(entry)}
              >
                {entry.kind === 'directory'
                  ? <FolderGlyph className='cx-mention-option-icon' />
                  : <FileGlyph className='cx-mention-option-icon' />}
                <span className='cx-mention-option-body'>
                  <span className='cx-mention-option-name'>{primary}</span>
                  {parent && <span className='cx-mention-option-parent'>{parent}</span>}
                </span>
                {isAdded && <span className='cx-mention-option-added'>{t('mentions.already.added')}</span>}
              </button>
            )
          })}
      </div>

      <div className='cx-mention-footer'>{t('mentions.hint.navigate')}</div>
    </div>
  )
}

/** Combined popover + immutable reference chips mount for minimal composer wiring. */
export function WorkspaceMentionOverlay({
  t,
  controller,
  disabled = false,
}: {
  readonly t: Copy
  readonly controller: WorkspaceMentionsController
  readonly disabled?: boolean
}) {
  return (
    <>
      <WorkspaceMentionPopover t={t} controller={controller} />
      <WorkspaceMentionChips
        t={t}
        references={controller.references}
        disabled={disabled}
        onRemove={controller.removeReference}
      />
    </>
  )
}

function AtMentionGlyph({ className }: { readonly className: string }) {
  return (
    <svg className={className} width='16' height='16' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='8' cy='8' r='2.35' stroke='currentColor' strokeWidth='1.35' />
      <path
        d='M10.35 5.65V8.5C10.35 9.48 11 10.1 11.82 10.1C12.82 10.1 13.5 9.25 13.5 7.9C13.5 4.86 11.04 2.5 8 2.5C4.96 2.5 2.5 4.96 2.5 8C2.5 11.04 4.96 13.5 8 13.5C9.32 13.5 10.48 13.06 11.35 12.32'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Shared `+` menu item (`引用文件 / 文件夹`) with clean no-workspace disabled state. */
export function WorkspaceMentionMenuItem({
  t,
  hasWorkspace,
  disabled = false,
  disabledReason,
  onSelect,
}: {
  readonly t: Copy
  readonly hasWorkspace: boolean
  readonly disabled?: boolean
  readonly disabledReason?: string
  readonly onSelect: () => void
}) {
  if (!hasWorkspace) {
    const reason = disabledReason ?? t('mentions.no.workspace')
    return (
      <button
        type='button'
        role='menuitem'
        className='cx-composer-menu-item cx-composer-menu-item-disabled'
        disabled
        aria-disabled='true'
        title={reason}
      >
        <AtMentionGlyph className='cx-composer-menu-icon' />
        <span className='cx-composer-menu-text'>
          <span className='cx-menu-item-title'>{t('mentions.menu.action')}</span>
          <span className='cx-menu-item-note'>{reason}</span>
        </span>
      </button>
    )
  }
  return (
    <button
      type='button'
      role='menuitem'
      className='cx-composer-menu-item'
      disabled={disabled}
      title={t('mentions.menu.note')}
      onClick={onSelect}
    >
      <AtMentionGlyph className='cx-composer-menu-icon' />
      <span className='cx-composer-menu-label'>{t('mentions.menu.action')}</span>
    </button>
  )
}
