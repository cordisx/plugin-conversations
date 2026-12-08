import { useEffect, useRef, useState } from 'cordisx/react'
import type { ModelProvidersFacade, ProviderIconMap } from './brand-icons.js'
import type { WebChatHeaderBridge } from './host-workspace.js'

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

/** Bind Host-rendered web-chat header actions (`toggle-search` and `new-chat`) cleanly for the active mount. */
export function useWebChatHeaderBridge({
  enabled,
  headerBridge,
  canCreate,
  busy,
  toggleSearch,
  openCreate,
}: {
  readonly enabled: boolean
  readonly headerBridge?: WebChatHeaderBridge
  readonly canCreate: boolean
  readonly busy: boolean
  readonly toggleSearch: () => void
  readonly openCreate: () => void
}) {
  const handlersRef = useRef({ toggleSearch, openCreate })
  handlersRef.current = { toggleSearch, openCreate }

  useEffect(() => {
    if (!enabled || !headerBridge) return
    return headerBridge.bind({
      toggleSearch: () => handlersRef.current.toggleSearch(),
      openCreate: () => handlersRef.current.openCreate(),
    })
  }, [enabled, headerBridge])

  useEffect(() => {
    if (!enabled || !headerBridge) return
    headerBridge.setCanCreate(canCreate && !busy)
  }, [busy, canCreate, enabled, headerBridge])
}
