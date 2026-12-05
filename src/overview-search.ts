import type { CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef, useState } from 'cordisx/react'
import { type Copy, diagnostic } from './locales.js'

type Params = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly canCatalogRead: boolean
  readonly liveRef: RefObject<boolean>
  readonly setError: Dispatch<SetStateAction<string>>
}

/**
 * Manages conversation list filter state, header search toggle state,
 * and debounced server-side catalog search queries with stale-response cancellation.
 */
export function useOverviewSearch({ t, platform, canCatalogRead, liveRef, setError }: Params) {
  const [filter, setFilter] = useState('')
  const [searchHits, setSearchHits] = useState<readonly CordisXSessionSummary[]>([])
  const [searchOpen, setSearchOpen] = useState(false)
  const filterRef = useRef('')
  const searchSeqRef = useRef(0)
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => {
    if (searchTimerRef.current !== undefined) {
      clearTimeout(searchTimerRef.current)
      searchTimerRef.current = undefined
    }
  }, [])

  const runServerSearch = async (term: string) => {
    const seq = ++searchSeqRef.current
    const trimmed = term.trim()
    if (!trimmed || !canCatalogRead) {
      setSearchHits([])
      return
    }
    try {
      const list = await platform.tasks.list({ limit: 40, searchTerm: trimmed })
      if (!liveRef.current || seq !== searchSeqRef.current) return
      if (list.ok) setSearchHits(list.value.sessions)
      else setError(diagnostic(Error(list.error.code), t))
    } catch (e) {
      if (liveRef.current && seq === searchSeqRef.current) setError(diagnostic(e, t))
    }
  }

  const handleFilterChange = (next: string) => {
    filterRef.current = next
    setFilter(next)
    if (searchTimerRef.current !== undefined) {
      clearTimeout(searchTimerRef.current)
      searchTimerRef.current = undefined
    }
    const trimmed = next.trim()
    if (!trimmed) {
      searchSeqRef.current += 1
      setSearchHits([])
      return
    }
    searchTimerRef.current = setTimeout(() => {
      searchTimerRef.current = undefined
      void runServerSearch(trimmed)
    }, 260)
  }

  const submitSearch = () => {
    if (searchTimerRef.current !== undefined) {
      clearTimeout(searchTimerRef.current)
      searchTimerRef.current = undefined
    }
    void runServerSearch(filterRef.current)
  }

  const toggleHeaderSearch = () => {
    if (searchOpen) {
      if (filterRef.current.trim()) handleFilterChange('')
      setSearchOpen(false)
    } else {
      setSearchOpen(true)
    }
  }

  return {
    filter,
    searchHits,
    searchOpen,
    setSearchOpen,
    setSearchHits,
    handleFilterChange,
    submitSearch,
    toggleHeaderSearch,
  }
}
