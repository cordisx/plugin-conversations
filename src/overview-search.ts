import type { CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef, useState } from 'cordisx/react'
import { type Copy, diagnostic } from './locales.js'
import { listTasksPaginated } from './native-session-metadata.js'

const URI_SESSION_PATTERNS = [
  /^codex:\/\/threads?\/([^/?#\s]+)/iu,
  /^conversation:\/\/([^/?#\s]+)/iu,
  /^agy:\/\/(?:threads?\/|conversations?\/)?([^/?#\s]+)/iu,
  /\/sessions\/[^/?#\s]+\/([^/?#\s]+)/iu,
  /[?&]sessionId=([^&#\s]+)/iu,
] as const

/** Extract a raw session/thread ID when the user pastes a `codex://threads/<id>` or deep-link URI. */
export function extractSessionIdFromSearchUri(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  for (const pattern of URI_SESSION_PATTERNS) {
    const match = pattern.exec(trimmed)
    if (match?.[1]) {
      try {
        return decodeURIComponent(match[1])
      } catch {
        return match[1]
      }
    }
  }
  return undefined
}

/** Toggle search bar visibility without wiping an active filter query. */
export function toggleSearchOpenState(
  state: { readonly open: boolean; readonly filter: string },
  nextOpen?: boolean,
): { readonly open: boolean; readonly filter: string } {
  return {
    open: nextOpen ?? !state.open,
    filter: state.filter,
  }
}

/** Run full-index server search with URI-to-sessionId fallback when a pasted URI returns 0 direct hits. */
export async function queryServerSearchMatches(
  platform: CordisXPlatform,
  rawTerm: string,
) {
  const trimmed = rawTerm.trim()
  if (!trimmed) return { ok: true as const, sessions: [] as readonly CordisXSessionSummary[] }
  const extractedId = extractSessionIdFromSearchUri(trimmed)
  const list = await listTasksPaginated(platform, { limit: 50, searchTerm: trimmed })
  if (!list.ok) return { ok: false as const, code: list.error.code }
  if (list.value.sessions.length === 0 && extractedId && extractedId !== trimmed) {
    const fallback = await listTasksPaginated(platform, { limit: 50, searchTerm: extractedId })
    if (fallback.ok) return { ok: true as const, sessions: fallback.value.sessions }
  }
  return { ok: true as const, sessions: list.value.sessions }
}

type Params = {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly canCatalogRead: boolean
  readonly liveRef: RefObject<boolean>
  readonly setError: Dispatch<SetStateAction<string>>
}

/**
 * Manages conversation list filter state, header search toggle state (preserving active filter
 * when collapsed), URI extraction, and debounced full-index backend search queries.
 */
export function useOverviewSearch({ t, platform, canCatalogRead, liveRef, setError }: Params) {
  const [filter, setFilter] = useState('')
  const [searchHits, setSearchHits] = useState<readonly CordisXSessionSummary[]>([])
  const [searchOpen, setSearchOpen] = useState(false)
  const [searching, setSearching] = useState(false)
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
      setSearching(false)
      return
    }
    setSearching(true)
    try {
      const result = await queryServerSearchMatches(platform, trimmed)
      if (!liveRef.current || seq !== searchSeqRef.current) return
      if (!result.ok) {
        setError(diagnostic(Error(result.code), t))
        return
      }
      setSearchHits(result.sessions)
    } catch (e) {
      if (liveRef.current && seq === searchSeqRef.current) setError(diagnostic(e, t))
    } finally {
      if (liveRef.current && seq === searchSeqRef.current) setSearching(false)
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
      setSearching(false)
      return
    }
    searchTimerRef.current = setTimeout(() => {
      searchTimerRef.current = undefined
      void runServerSearch(trimmed)
    }, 200)
  }

  const clearFilter = () => {
    handleFilterChange('')
  }

  const submitSearch = () => {
    if (searchTimerRef.current !== undefined) {
      clearTimeout(searchTimerRef.current)
      searchTimerRef.current = undefined
    }
    void runServerSearch(filterRef.current)
  }

  /** Toggle search bar visibility without wiping an active filter query. */
  const toggleHeaderSearch = () => {
    setSearchOpen(current => !current)
  }

  return {
    filter,
    searchHits,
    searchOpen,
    searching,
    setSearchOpen,
    setSearchHits,
    handleFilterChange,
    clearFilter,
    submitSearch,
    toggleHeaderSearch,
  }
}
