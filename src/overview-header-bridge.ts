import { useEffect, useRef, useState } from 'cordisx/react'
import type { ModelProvidersFacade, ProviderIconMap } from './brand-icons.js'
import type { WebChatHeaderBridge } from './host-workspace.js'
import type { GroupMode } from './organization.js'

/** Subscribe to Host-published model provider icons while failing gracefully to neutral glyphs. */
export function useProviderIcons(modelProviders?: ModelProvidersFacade): ProviderIconMap {
  const [providerIcons, setProviderIcons] = useState<ProviderIconMap>(() => new Map())
  useEffect(() => {
    if (!modelProviders) return
    const read = () => {
      try {
        setProviderIcons(new Map(modelProviders.list().map(item => [item.providerId, item])))
      } catch { /* Keep the neutral fallback. */ }
    }
    read()
    try {
      return modelProviders.subscribe(read)
    } catch {
      return undefined
    }
  }, [modelProviders])
  return providerIcons
}

/** Bind Host-rendered web-chat header actions (`toggle-search` and `more` menu actions) cleanly for the active mount. */
export function useWebChatHeaderBridge({
  enabled,
  headerBridge,
  canCreate,
  busy,
  toggleSearch,
  toggleFocusView,
  toggleMoreMenu,
  setGroupMode,
  toggleArchived,
  expandAllGroups,
  collapseAllGroups,
  refreshList,
}: {
  readonly enabled: boolean
  readonly headerBridge?: WebChatHeaderBridge
  readonly canCreate: boolean
  readonly busy: boolean
  readonly toggleSearch: () => void
  readonly toggleFocusView?: () => void
  readonly toggleMoreMenu: () => void
  readonly setGroupMode: (mode: GroupMode) => void
  readonly toggleArchived: () => void
  readonly expandAllGroups: () => void
  readonly collapseAllGroups: () => void
  readonly refreshList: () => void
}) {
  const handlersRef = useRef({
    toggleSearch,
    toggleFocusView,
    toggleMoreMenu,
    setGroupMode,
    toggleArchived,
    expandAllGroups,
    collapseAllGroups,
    refreshList,
  })
  handlersRef.current = {
    toggleSearch,
    toggleFocusView,
    toggleMoreMenu,
    setGroupMode,
    toggleArchived,
    expandAllGroups,
    collapseAllGroups,
    refreshList,
  }

  useEffect(() => {
    if (!enabled || !headerBridge) return
    return headerBridge.bind({
      toggleSearch: () => handlersRef.current.toggleSearch(),
      toggleFocusView: () => handlersRef.current.toggleFocusView?.(),
      toggleMoreMenu: () => handlersRef.current.toggleMoreMenu(),
      setGroupMode: mode => handlersRef.current.setGroupMode(mode),
      toggleArchived: () => handlersRef.current.toggleArchived(),
      expandAllGroups: () => handlersRef.current.expandAllGroups(),
      collapseAllGroups: () => handlersRef.current.collapseAllGroups(),
      refreshList: () => handlersRef.current.refreshList(),
    })
  }, [enabled, headerBridge])

  useEffect(() => {
    if (!enabled || !headerBridge) return
    headerBridge.setCanCreate(canCreate && !busy)
  }, [busy, canCreate, enabled, headerBridge])
}
