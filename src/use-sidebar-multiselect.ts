import type { CordisXSessionSummary } from 'cordisx/contracts'
import { useEffect, useMemo, useState } from 'cordisx/react'
import type { ConversationSection } from './organization.js'
import { key } from './session.js'
import {
  collectVisibleSessionKeys,
  createEmptySidebarMultiSelect,
  pruneSidebarMultiSelect,
  rangeSelectSidebarMultiSelect,
  type SidebarMultiSelectState,
  toggleSidebarMultiSelect,
} from './sidebar-multiselect.js'

/** Ephemeral sidebar multi-select hook (zero UI/CSS imports so L0 stays lean). */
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
