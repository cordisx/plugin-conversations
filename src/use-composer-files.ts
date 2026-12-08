import type { CordisXModelDescriptor, CordisXPlatform } from 'cordisx/contracts'
import { type ComponentProps, type RefObject, useEffect, useRef, useState } from 'cordisx/react'
import {
  evaluateStagedFilesForSend,
  evaluateStagedFilesForSteer,
  extractClipboardFiles,
  extractPastedFileNames,
  type FileStageRejection,
  resolveTurnFilesCapability,
  resolveTurnSteerFilesCapability,
  type StagedTurnFile,
  type TurnFilesCapabilityState,
  type TurnFilesSendEvaluation,
  type TurnSteerFilesCapabilityState,
} from './composer-attachments.js'
import { type ComposerFileIntakeQueue, createComposerFileIntakeQueue } from './composer-file-queue.js'
import { executeComposerPaste } from './composer-paste.js'
import {
  draftFileScopeKey,
  enqueueDraftFileOp,
  type PlatformDraftFileScopeV1,
  putDraftFileWithReconcile,
  removeDraftFileWithReconcile,
  resolveDraftFilesService,
  restoreDraftFilesForScope,
  shouldGuardUnsavedDraftFiles,
} from './draft-files-client.js'

export type DivPasteHandler = NonNullable<ComponentProps<'div'>['onPaste']>
export type FileInputChangeHandler = NonNullable<ComponentProps<'input'>['onChange']>

export type ComposerFilesController = {
  readonly files: readonly StagedTurnFile[]
  readonly capability: TurnFilesCapabilityState
  readonly steerCapability: TurnSteerFilesCapabilityState
  readonly sendEvaluation: TurnFilesSendEvaluation
  readonly steerEvaluation: TurnFilesSendEvaluation
  readonly rejections: readonly FileStageRejection[]
  readonly disabledPasteNames: readonly string[]
  readonly pasteRejectionBlocked: boolean
  readonly reading: boolean
  readonly inputRef: RefObject<HTMLInputElement | null>
  readonly openFilePicker: () => void
  readonly handleFileInputChange: FileInputChangeHandler
  readonly handlePaste: DivPasteHandler
  readonly removeFile: (id: string) => void
  readonly removeFiles: (ids: readonly string[]) => void
  readonly detachLocalFiles: (ids: readonly string[]) => void
  readonly clearFiles: () => void
  readonly dismissNotices: () => void
}

/**
 * Manages memory-only staged turn files for one composer scope:
 * - Separates local in-memory staging of valid user pastes (bounded by size, format, count, and scope/epoch)
 *   from authorized network transmission (`evaluateStagedFilesForSend` + `dispatchFilesWithReceipt`),
 *   so valid pastes survive incompatible model/Host targets without gaining send capability or downgrading to plain text.
 * - Unstageable pastes preserve the original draft and pause sending until explicitly dismissed by the user.
 * - Plain-text pastes pass through natively untouched. Never persists base64 payloads to durable documents.
 */
export function useComposerFiles({
  scopeKey = 'default',
  draftFileScope,
  onStageFile,
  platform,
  supportedCapabilities,
  platformMode,
  model,
  running = false,
  activeTurnId,
  continuationPending = false,
  targetChangePending = false,
  disabled = false,
  initialFiles,
}: {
  readonly scopeKey?: string
  readonly draftFileScope?: PlatformDraftFileScopeV1
  readonly onStageFile?: (file: StagedTurnFile) => void
  readonly platform: Pick<CordisXPlatform, 'turns'> | undefined
  readonly supportedCapabilities: readonly string[]
  readonly platformMode?: 'unavailable' | 'read-only' | 'read-write'
  readonly model: Pick<CordisXModelDescriptor, 'features' | 'ref'> | undefined
  readonly running?: boolean
  readonly activeTurnId?: string
  readonly continuationPending?: boolean
  readonly targetChangePending?: boolean
  readonly disabled?: boolean
  readonly initialFiles?: readonly StagedTurnFile[]
}): ComposerFilesController {
  const [files, setFiles] = useState<readonly StagedTurnFile[]>(() => initialFiles ?? [])
  const [confirmedPersistedIds, setConfirmedPersistedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [restorePartial, setRestorePartial] = useState(false)
  const [restoreRetrySeq, setRestoreRetrySeq] = useState(0)
  const [restoring, setRestoring] = useState(false)
  const [rejections, setRejections] = useState<readonly FileStageRejection[]>([])
  const [disabledPasteNames, setDisabledPasteNames] = useState<readonly string[]>([])
  const [pasteRejectionBlocked, setPasteRejectionBlocked] = useState(false)
  const [reading, setReading] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const queueRef = useRef<ComposerFileIntakeQueue | null>(null)
  const scopeRef = useRef(scopeKey)
  const mountedRef = useRef(true)
  const onStageFileRef = useRef(onStageFile)
  onStageFileRef.current = onStageFile
  const pasteBlockedRef = useRef(false)
  pasteBlockedRef.current = pasteRejectionBlocked
  const draftFiles = resolveDraftFilesService(platform)
  const hasDraftFiles = !!draftFiles
  const draftFilesRef = useRef(draftFiles)
  draftFilesRef.current = draftFiles
  const draftScopeRef = useRef(draftFileScope)
  draftScopeRef.current = draftFileScope
  const draftScopeKey = draftFileScope ? draftFileScopeKey(draftFileScope) : undefined
  const draftScopeKeyRef = useRef(draftScopeKey)
  draftScopeKeyRef.current = draftScopeKey
  const restoreBlockedRef = useRef(false)

  if (queueRef.current === null) {
    queueRef.current = createComposerFileIntakeQueue({
      initialScopeKey: scopeKey,
      initialFiles,
      onFileAdded: file => {
        onStageFileRef.current?.(file)
        const svc = draftFilesRef.current
        const scope = draftScopeRef.current
        const opScopeKey = draftScopeKeyRef.current
        if (svc && scope && opScopeKey) {
          void enqueueDraftFileOp(scope, () => putDraftFileWithReconcile(svc, scope, file)).then(status => {
            if (status === 'ok' && mountedRef.current && draftScopeKeyRef.current === opScopeKey) {
              setConfirmedPersistedIds(prev => {
                if (prev.has(file.id)) return prev
                const next = new Set(prev)
                next.add(file.id)
                return next
              })
            }
          })
        }
      },
      onFilesChange: next => setFiles(next),
      onRejections: (next, append) =>
        setRejections(current => {
          if (next.length === 0) return pasteBlockedRef.current ? current : []
          return append || pasteBlockedRef.current ? [...current, ...next] : next
        }),
      onReadingChange: next => setReading(next),
    })
  }

  useEffect(() => {
    if (scopeRef.current !== scopeKey) {
      scopeRef.current = scopeKey
      pasteBlockedRef.current = false
      queueRef.current?.setScope(scopeKey, initialFiles)
      setConfirmedPersistedIds(new Set())
      setRestorePartial(false)
      setRejections([])
      setDisabledPasteNames([])
      setPasteRejectionBlocked(false)
    }
  }, [scopeKey])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      queueRef.current?.dispose()
    }
  }, [])

  useEffect(() => {
    const svc = draftFilesRef.current
    if (!hasDraftFiles || !svc || !draftFileScope || !draftScopeKey) {
      setRestoring(false)
      return
    }
    let activeRestore = true
    const scope = draftFileScope
    const markRestoreFailed = () => {
      setRestoring(false)
      setRestorePartial(true)
      restoreBlockedRef.current = true
      pasteBlockedRef.current = true
      setPasteRejectionBlocked(true)
      setRejections(cur =>
        cur.some(item => item.name === 'draft-files' && item.reason === 'read-failed')
          ? cur
          : [...cur, { name: 'draft-files', reason: 'read-failed' }]
      )
    }
    setRestoring(true)
    setRestorePartial(false)
    void enqueueDraftFileOp(scope, () => restoreDraftFilesForScope(svc, scope)).then(
      res => {
        if (!activeRestore || !mountedRef.current || draftScopeKeyRef.current !== draftScopeKey) return
        if (res.status !== 'ok') {
          markRestoreFailed()
          return
        }
        setRestoring(false)
        if (res.partial) {
          markRestoreFailed()
        } else {
          setRestorePartial(false)
          if (restoreBlockedRef.current) {
            restoreBlockedRef.current = false
            pasteBlockedRef.current = false
            setPasteRejectionBlocked(false)
            setRejections(cur => cur.filter(item => !(item.name === 'draft-files' && item.reason === 'read-failed')))
          }
        }
        if (res.files.length > 0) {
          queueRef.current?.mergeRestoredFiles(res.files)
          setConfirmedPersistedIds(prev => {
            const next = new Set(prev)
            for (const item of res.files) next.add(item.id)
            return next
          })
        }
      },
      () => {
        if (!activeRestore || !mountedRef.current || draftScopeKeyRef.current !== draftScopeKey) return
        markRestoreFailed()
      },
    )
    return () => {
      activeRestore = false
    }
  }, [hasDraftFiles, draftScopeKey, restoreRetrySeq])

  const needsUnloadGuard = shouldGuardUnsavedDraftFiles({
    files,
    confirmedIds: confirmedPersistedIds,
    hasDraftFilesService: !!draftFiles,
    restorePartial,
  })

  // Guard unload/refresh whenever any staged file is not confirmed persisted by Host draftFiles.
  useEffect(() => {
    if (!needsUnloadGuard || typeof window === 'undefined') return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [needsUnloadGuard])

  const baseCapability = resolveTurnFilesCapability({
    platform,
    supportedCapabilities,
    platformMode,
    model,
  })
  const steerCapability = resolveTurnSteerFilesCapability({
    platform,
    supportedCapabilities,
    platformMode,
    model,
  })
  const capability: TurnFilesCapabilityState =
    !baseCapability.canSelectText && running && !continuationPending && !targetChangePending
      && steerCapability.canSteerText
      ? {
        canSelectText: true,
        canSelectImages: steerCapability.canSteerImages,
        acceptAttr: steerCapability.canSteerImages
          ? 'text/plain,.txt,image/png,.png,image/jpeg,.jpg,.jpeg'
          : 'text/plain,.txt',
      }
      : baseCapability
  const sendEvaluation = evaluateStagedFilesForSend({
    platform,
    supportedCapabilities,
    platformMode,
    model,
    files,
    running,
    continuationPending,
  })
  const steerEvaluation = evaluateStagedFilesForSteer({
    platform,
    supportedCapabilities,
    platformMode,
    model,
    files,
    activeTurnId,
    continuationPending,
    targetChangePending,
  })

  const openFilePicker = () => {
    if (disabled || !capability.canSelectText) return
    inputRef.current?.click()
  }

  const handleFileInputChange: FileInputChangeHandler = event => {
    const picked = event.currentTarget.files ? Array.from(event.currentTarget.files) : []
    event.currentTarget.value = ''
    if (disabled || picked.length === 0) return
    setDisabledPasteNames([])
    void queueRef.current?.enqueue(picked, {
      allowGeneratedName: false,
      allowImages: capability.canSelectImages,
    })
  }

  const handlePaste: DivPasteHandler = event => {
    const queue = queueRef.current
    if (!queue) return
    const clipboardFiles = extractClipboardFiles(event.clipboardData)
    const fallbackFileNames = clipboardFiles.length === 0 ? extractPastedFileNames(event.clipboardData) : []
    const hasPlainText = Boolean(event.clipboardData?.getData('text/plain'))
    void executeComposerPaste({
      queue,
      files: clipboardFiles,
      fallbackFileNames,
      hasPlainText,
      disabled,
      preventDefault: () => event.preventDefault(),
      onDisabledPaste: names => setDisabledPasteNames(names),
      onUnreadableRejections: items =>
        setRejections(current => (pasteBlockedRef.current ? [...current, ...items] : items)),
      onPasteBlockedChange: blocked => {
        if (blocked) {
          pasteBlockedRef.current = true
          setPasteRejectionBlocked(true)
        }
      },
    })
  }

  return {
    files,
    capability,
    steerCapability,
    sendEvaluation,
    steerEvaluation,
    rejections,
    disabledPasteNames,
    pasteRejectionBlocked,
    reading: reading || restoring,
    inputRef,
    openFilePicker,
    handleFileInputChange,
    handlePaste,
    removeFile: id => {
      const targetFile = queueRef.current?.getFiles().find(item => item.id === id)
      queueRef.current?.removeFile(id)
      setConfirmedPersistedIds(prev => {
        if (!prev.has(id)) return prev
        const next = new Set(prev)
        next.delete(id)
        return next
      })
      if (!pasteBlockedRef.current) setRejections([])
      if (targetFile && draftFilesRef.current && draftScopeRef.current) {
        const svc = draftFilesRef.current
        const scope = draftScopeRef.current
        void enqueueDraftFileOp(scope, () => removeDraftFileWithReconcile(svc, scope, targetFile))
      }
    },
    removeFiles: ids => {
      const idSet = new Set(ids)
      const removed = queueRef.current?.getFiles().filter(item => idSet.has(item.id)) ?? []
      queueRef.current?.removeFiles(ids)
      setConfirmedPersistedIds(prev => {
        let changed = false
        const next = new Set(prev)
        for (const id of ids) {
          if (next.delete(id)) changed = true
        }
        return changed ? next : prev
      })
      if (!pasteBlockedRef.current) setRejections([])
      if (removed.length > 0 && draftFilesRef.current && draftScopeRef.current) {
        const svc = draftFilesRef.current
        const scope = draftScopeRef.current
        for (const item of removed) {
          void enqueueDraftFileOp(scope, () => removeDraftFileWithReconcile(svc, scope, item))
        }
      }
    },
    detachLocalFiles: ids => {
      queueRef.current?.removeFiles(ids)
      setConfirmedPersistedIds(prev => {
        let changed = false
        const next = new Set(prev)
        for (const id of ids) {
          if (next.delete(id)) changed = true
        }
        return changed ? next : prev
      })
      if (!pasteBlockedRef.current) setRejections([])
    },
    clearFiles: () => {
      const removed = queueRef.current?.getFiles() ?? []
      pasteBlockedRef.current = false
      queueRef.current?.clearFiles()
      setConfirmedPersistedIds(new Set())
      setRejections([])
      setDisabledPasteNames([])
      setPasteRejectionBlocked(false)
      if (removed.length > 0 && draftFilesRef.current && draftScopeRef.current) {
        const svc = draftFilesRef.current
        const scope = draftScopeRef.current
        for (const item of removed) {
          void enqueueDraftFileOp(scope, () => removeDraftFileWithReconcile(svc, scope, item))
        }
      }
    },
    dismissNotices: () => {
      if (restorePartial && draftFilesRef.current && draftScopeRef.current) {
        // Never silently abandon failed/partial draft-file restore; retry restore instead.
        setRestoreRetrySeq(seq => seq + 1)
        return
      }
      pasteBlockedRef.current = false
      setRejections([])
      setDisabledPasteNames([])
      setPasteRejectionBlocked(false)
    },
  }
}
