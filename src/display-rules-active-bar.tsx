import type { CordisXSessionSummary } from 'cordisx/contracts'
import { lazy, Suspense, useEffect, useRef, useState } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'
import { DeleteSessionDialog } from './delete-session-dialog.js'
import type { Copy } from './locales.js'
import type { MeshPeerDescriptor } from './mesh-peer-meta.js'
import { collectRuleMatchedSessionKeys, type SidebarRulesState } from './organization-hidden-rules.js'
import type { MeshNodeCatalog } from './mesh-peer-meta.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { displayTitle } from './prefix.js'
import { key } from './session.js'
import type { DisplayRulesMode } from './sidebar-display-rules.js'
import {
  applyFocusViewToSections,
  buildFocusViewStorageKey,
  readPersistedFocusView,
  writePersistedFocusView,
} from './sidebar-focus-view.js'
import type { ConversationSection, OrganizationState } from './organization.js'
import './display-rules-active-bar.css'

const LazyDisplayRulesDialog = lazy(async () => ({
  default: (await import('./display-rules-dialog.js')).DisplayRulesDialog,
}))

const { Button } = cordisxUi

/** Persist per-host Focus View toggle and react to hosted header toggle command sequences. */
export function useFocusViewState(hostId: string | undefined, toggleSeq: number) {
  const storageKey = hostId?.trim() ? buildFocusViewStorageKey(hostId) : undefined
  const [focusView, setFocusView] = useState(() => readPersistedFocusView(storageKey))
  const prevStorageKeyRef = useRef(storageKey)
  const lastToggleSeqRef = useRef(toggleSeq)

  useEffect(() => {
    if (prevStorageKeyRef.current === storageKey) return
    prevStorageKeyRef.current = storageKey
    setFocusView(readPersistedFocusView(storageKey))
  }, [storageKey])

  useEffect(() => {
    if (toggleSeq === lastToggleSeqRef.current) return
    lastToggleSeqRef.current = toggleSeq
    setFocusView(current => {
      const next = !current
      writePersistedFocusView(storageKey, next)
      return next
    })
  }, [storageKey, toggleSeq])

  const toggleFocusView = () => {
    setFocusView(current => {
      const next = !current
      writePersistedFocusView(storageKey, next)
      return next
    })
  }

  return {
    focusView,
    toggleFocusView,
    applyFocusView: (sections: readonly ConversationSection[], org: OrganizationState, enabled: boolean) =>
      applyFocusViewToSections({ sections, org, enabled }).sections,
  }
}

export { applyFocusViewToSections }

export function buildUnhideAllHandler({
  org,
  runtimeTargets,
  meshCatalog,
  onUnhideAllInSection,
}: {
  readonly org: OrganizationState
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly meshCatalog: MeshNodeCatalog
  readonly onUnhideAllInSection?: (
    sectionId: string,
    hiddenSessions: readonly CordisXSessionSummary[],
    ruleMatchedKeys: ReadonlySet<string>,
  ) => void
}) {
  if (!onUnhideAllInSection) return undefined
  return (section: ConversationSection) => {
    const hiddenItems = section.hiddenItems ?? []
    if (hiddenItems.length === 0) return
    onUnhideAllInSection(
      section.id,
      hiddenItems,
      collectRuleMatchedSessionKeys({
        org,
        sectionId: section.id,
        sessions: hiddenItems,
        runtimeTargets,
        meshCatalog,
      }),
    )
  }
}

export function FocusViewEmptyState({ t, onExit }: { readonly t: Copy; readonly onExit: () => void }) {
  return (
    <div className='cx-focus-view-empty' data-focus-view-empty='true'>
      <p className='cx-focus-view-empty-text'>{t('focus.view.empty')}</p>
      <Button variant='ghost' className='cx-rules-chip-btn' data-focus-view-exit='true' onClick={onExit}>
        {t('focus.view.empty.exit')}
      </Button>
    </div>
  )
}

export function SidebarListDialogs({
  t,
  org,
  rawSections,
  sidebarRulesState,
  rulesDialogScope,
  remotePeers,
  pendingDeleteSession,
  busy,
  onChangeRulesState,
  onCloseRulesDialog,
  onCloseDeleteDialog,
  onDeleteSession,
}: {
  readonly t: Copy
  readonly org: OrganizationState
  readonly rawSections: readonly ConversationSection[]
  readonly sidebarRulesState: SidebarRulesState
  readonly rulesDialogScope: string | null
  readonly remotePeers: readonly MeshPeerDescriptor[]
  readonly pendingDeleteSession: CordisXSessionSummary | null
  readonly busy: boolean
  readonly onChangeRulesState: (next: SidebarRulesState) => void
  readonly onCloseRulesDialog: () => void
  readonly onCloseDeleteDialog: () => void
  readonly onDeleteSession?: (session: CordisXSessionSummary) => Promise<void>
}) {
  return (
    <>
      {rulesDialogScope !== null && (
        <Suspense fallback={null}>
          <LazyDisplayRulesDialog
            t={t}
            open={true}
            rulesState={sidebarRulesState}
            onChangeRulesState={onChangeRulesState}
            sections={rawSections.flatMap(sec => [
              ...(sec.kind !== 'project-root' ? [{ id: sec.id, label: sec.label }] : []),
              ...(sec.children?.map(child => ({ id: child.id, label: child.label })) ?? []),
            ])}
            initialScope={rulesDialogScope}
            remotePeers={remotePeers}
            onClose={onCloseRulesDialog}
          />
        </Suspense>
      )}
      {pendingDeleteSession && (
        <DeleteSessionDialog
          t={t}
          open={true}
          sessionRef={pendingDeleteSession.ref}
          displayName={org.sessions[key(pendingDeleteSession.ref)]?.customTitle
            || displayTitle(pendingDeleteSession.title, pendingDeleteSession.ref.remoteSessionId)}
          nativeTitle={displayTitle(pendingDeleteSession.title, pendingDeleteSession.ref.remoteSessionId)}
          busy={busy}
          onClose={onCloseDeleteDialog}
          onConfirm={async () => {
            if (onDeleteSession) await onDeleteSession(pendingDeleteSession)
          }}
        />
      )}
    </>
  )
}

export function DisplayRulesActiveBar({
  t,
  mode = 'blacklist',
  totalHiddenCount,
  activeRuleCount,
  bypass,
  onToggleBypass,
  onOpenManage,
}: {
  readonly t: Copy
  readonly mode?: DisplayRulesMode
  readonly totalHiddenCount: number
  readonly activeRuleCount: number
  readonly bypass: boolean
  readonly onToggleBypass: () => void
  readonly onOpenManage: () => void
}) {
  if (activeRuleCount === 0 || (!bypass && totalHiddenCount === 0)) return null

  return (
    <div
      className='cx-rules-active-bar'
      role='status'
      data-rules-bar='true'
      data-rules-mode={mode}
      data-bypass={bypass ? 'true' : undefined}
    >
      <span className='cx-rules-active-summary'>
        {bypass
          ? t('rules.banner.bypassed')
          : `${t('rules.banner.hidden.prefix')} ${totalHiddenCount} ${t('rules.banner.hidden.suffix')}`}
      </span>
      <span className='cx-rules-active-actions'>
        <Button
          variant='ghost'
          className='cx-rules-chip-btn'
          data-rules-action='manage'
          onClick={onOpenManage}
        >
          {t('rules.banner.manage')}
        </Button>
        <Button
          variant='ghost'
          className='cx-rules-chip-btn'
          data-rules-action='toggle-bypass'
          onClick={onToggleBypass}
        >
          {bypass ? t('rules.banner.restore') : t('rules.banner.show.all')}
        </Button>
      </span>
    </div>
  )
}
