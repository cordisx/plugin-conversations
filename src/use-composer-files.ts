import type { CordisXModelDescriptor, CordisXPlatform } from 'cordisx/contracts'
import { type ComponentProps, type RefObject, useEffect, useRef, useState } from 'cordisx/react'
import {
  evaluateStagedFilesForSend,
  extractClipboardFiles,
  extractPastedFileNames,
  type FileStageRejection,
  resolveTurnFilesCapability,
  type StagedTurnFile,
  type TurnFilesCapabilityState,
  type TurnFilesSendEvaluation,
} from './composer-attachments.js'
import { type ComposerFileIntakeQueue, createComposerFileIntakeQueue } from './composer-file-queue.js'
import { executeComposerPaste } from './composer-paste.js'

export type DivPasteHandler = NonNullable<ComponentProps<'div'>['onPaste']>
export type FileInputChangeHandler = NonNullable<ComponentProps<'input'>['onChange']>

export type ComposerFilesController = {
  readonly files: readonly StagedTurnFile[]
  readonly capability: TurnFilesCapabilityState
  readonly sendEvaluation: TurnFilesSendEvaluation
  readonly rejections: readonly FileStageRejection[]
  readonly disabledPasteNames: readonly string[]
  readonly pasteRejectionBlocked: boolean
  readonly reading: boolean
  readonly inputRef: RefObject<HTMLInputElement | null>
  readonly openFilePicker: () => void
  readonly handleFileInputChange: FileInputChangeHandler
  readonly handlePaste: DivPasteHandler
  readonly removeFile: (id: string) => void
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
  platform,
  supportedCapabilities,
  platformMode,
  model,
  running = false,
  continuationPending = false,
  disabled = false,
  initialFiles,
}: {
  readonly scopeKey?: string
  readonly platform: Pick<CordisXPlatform, 'turns'> | undefined
  readonly supportedCapabilities: readonly string[]
  readonly platformMode?: 'unavailable' | 'read-only' | 'read-write'
  readonly model: Pick<CordisXModelDescriptor, 'features' | 'ref'> | undefined
  readonly running?: boolean
  readonly continuationPending?: boolean
  readonly disabled?: boolean
  readonly initialFiles?: readonly StagedTurnFile[]
}): ComposerFilesController {
  const [files, setFiles] = useState<readonly StagedTurnFile[]>(() => initialFiles ?? [])
  const [rejections, setRejections] = useState<readonly FileStageRejection[]>([])
  const [disabledPasteNames, setDisabledPasteNames] = useState<readonly string[]>([])
  const [pasteRejectionBlocked, setPasteRejectionBlocked] = useState(false)
  const [reading, setReading] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const queueRef = useRef<ComposerFileIntakeQueue | null>(null)
  const scopeRef = useRef(scopeKey)
  const pasteBlockedRef = useRef(false)
  pasteBlockedRef.current = pasteRejectionBlocked

  if (queueRef.current === null) {
    queueRef.current = createComposerFileIntakeQueue({
      initialScopeKey: scopeKey,
      initialFiles,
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
      setRejections([])
      setDisabledPasteNames([])
      setPasteRejectionBlocked(false)
    }
  }, [scopeKey])

  useEffect(() => () => {
    queueRef.current?.dispose()
  }, [])

  const capability = resolveTurnFilesCapability({
    platform,
    supportedCapabilities,
    platformMode,
    model,
  })
  const sendEvaluation = evaluateStagedFilesForSend({
    platform,
    supportedCapabilities,
    platformMode,
    model,
    files,
    running,
    continuationPending,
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
    sendEvaluation,
    rejections,
    disabledPasteNames,
    pasteRejectionBlocked,
    reading,
    inputRef,
    openFilePicker,
    handleFileInputChange,
    handlePaste,
    removeFile: id => {
      queueRef.current?.removeFile(id)
      if (!pasteBlockedRef.current) setRejections([])
    },
    clearFiles: () => {
      pasteBlockedRef.current = false
      queueRef.current?.clearFiles()
      setRejections([])
      setDisabledPasteNames([])
      setPasteRejectionBlocked(false)
    },
    dismissNotices: () => {
      pasteBlockedRef.current = false
      setRejections([])
      setDisabledPasteNames([])
      setPasteRejectionBlocked(false)
    },
  }
}
