import { useEffect, useState } from 'cordisx/react'
import { DEFAULT_CLONE_DIR, normalizeDefaultCloneDir } from './workspace-git-client.js'

export const CONVERSATIONS_UI_PREFERENCES_STORAGE_KEY = 'cordisx.conversations.ui-preferences/v1'

export type ConversationsUiPreferences = {
  readonly version: 1
  /** Whether the right-side turn timeline rail is rendered beside the conversation history. */
  readonly showSessionTimeline: boolean
  /** Whether detachable right-dock tabs (e.g. remote browser) show the inline Hide icon button on the far right. */
  readonly showRightDockHideButton: boolean
  /** Default local base directory used when auto-cloning remote-only Git repositories. */
  readonly defaultCloneDir: string
}

export const DEFAULT_CONVERSATIONS_UI_PREFERENCES: ConversationsUiPreferences = {
  version: 1,
  showSessionTimeline: true,
  showRightDockHideButton: true,
  defaultCloneDir: DEFAULT_CLONE_DIR,
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): StorageLike | undefined {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage
    }
  } catch { /* Restricted storage context. */ }
  return undefined
}

export function normalizeConversationsUiPreferences(raw: unknown): ConversationsUiPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return DEFAULT_CONVERSATIONS_UI_PREFERENCES
  }
  const showRaw = Reflect.get(raw, 'showSessionTimeline')
  const hideBtnRaw = Reflect.get(raw, 'showRightDockHideButton')
  const cloneDirRaw = Reflect.get(raw, 'defaultCloneDir')
  return {
    version: 1,
    showSessionTimeline: typeof showRaw === 'boolean' ? showRaw : true,
    showRightDockHideButton: typeof hideBtnRaw === 'boolean' ? hideBtnRaw : true,
    defaultCloneDir: normalizeDefaultCloneDir(cloneDirRaw),
  }
}

export function readConversationsUiPreferences(
  storage: StorageLike | undefined = defaultStorage(),
): ConversationsUiPreferences {
  if (!storage) return DEFAULT_CONVERSATIONS_UI_PREFERENCES
  try {
    const raw = storage.getItem(CONVERSATIONS_UI_PREFERENCES_STORAGE_KEY)
    if (!raw) return DEFAULT_CONVERSATIONS_UI_PREFERENCES
    return normalizeConversationsUiPreferences(JSON.parse(raw))
  } catch {
    return DEFAULT_CONVERSATIONS_UI_PREFERENCES
  }
}

const subscribers = new Set<(next: ConversationsUiPreferences) => void>()

export function subscribeConversationsUiPreferences(
  listener: (next: ConversationsUiPreferences) => void,
): () => void {
  subscribers.add(listener)
  return () => {
    subscribers.delete(listener)
  }
}

export function broadcastConversationsUiPreferences(next: ConversationsUiPreferences): void {
  for (const listener of [...subscribers]) {
    try {
      listener(next)
    } catch { /* Isolate subscriber failures. */ }
  }
}

export function writeConversationsUiPreferences(
  prefs: ConversationsUiPreferences,
  storage: StorageLike | undefined = defaultStorage(),
): ConversationsUiPreferences {
  const normalized = normalizeConversationsUiPreferences(prefs)
  if (storage) {
    try {
      storage.setItem(CONVERSATIONS_UI_PREFERENCES_STORAGE_KEY, JSON.stringify(normalized))
    } catch { /* Ignore storage quota / privacy mode failures. */ }
  }
  broadcastConversationsUiPreferences(normalized)
  return normalized
}

export function setShowSessionTimeline(
  prefs: ConversationsUiPreferences,
  showSessionTimeline: boolean,
): ConversationsUiPreferences {
  if (prefs.showSessionTimeline === showSessionTimeline) return prefs
  return { ...prefs, version: 1, showSessionTimeline }
}

export function setShowRightDockHideButton(
  prefs: ConversationsUiPreferences,
  showRightDockHideButton: boolean,
): ConversationsUiPreferences {
  if (prefs.showRightDockHideButton === showRightDockHideButton) return prefs
  return { ...prefs, version: 1, showRightDockHideButton }
}

export function setDefaultCloneDir(
  prefs: ConversationsUiPreferences,
  defaultCloneDir: string,
): ConversationsUiPreferences {
  const normalized = normalizeDefaultCloneDir(defaultCloneDir)
  if (prefs.defaultCloneDir === normalized) return prefs
  return { ...prefs, version: 1, defaultCloneDir: normalized }
}

export function resetConversationsUiPreferences(
  storage: StorageLike | undefined = defaultStorage(),
): ConversationsUiPreferences {
  return writeConversationsUiPreferences(DEFAULT_CONVERSATIONS_UI_PREFERENCES, storage)
}

export function useConversationsUiPreferences(): ConversationsUiPreferences {
  const [prefs, setPrefs] = useState<ConversationsUiPreferences>(() => readConversationsUiPreferences())

  useEffect(() => {
    const unsubscribe = subscribeConversationsUiPreferences(setPrefs)
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === CONVERSATIONS_UI_PREFERENCES_STORAGE_KEY) {
        setPrefs(readConversationsUiPreferences())
      }
    }
    if (typeof window !== 'undefined') window.addEventListener('storage', onStorage)
    return () => {
      unsubscribe()
      if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
    }
  }, [])

  return prefs
}
