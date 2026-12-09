import { useEffect, useRef } from 'cordisx/react'
import {
  type FileRejectionReason,
  type FileStageRejection,
  formatByteSize,
  type StagedTurnFile,
  type TurnFilesCapabilityUnavailableReason,
  type TurnFilesSendEvaluation,
  type TurnFilesSubmitBlockReason,
} from './composer-attachments.js'
import type { Copy, CopyKey } from './locales.js'
import { dismissToast, pushToast } from './toast-notifications.js'

const REJECTION_REASON_KEYS: Readonly<Record<FileRejectionReason, CopyKey>> = {
  'invalid-name': 'attach.reject.name',
  'empty-file': 'attach.reject.empty',
  'file-too-large': 'attach.reject.size',
  'total-too-large': 'attach.reject.total',
  'count-limit': 'attach.reject.count',
  'unsupported-type': 'attach.reject.type',
  'invalid-utf8': 'attach.reject.utf8',
  'invalid-image': 'attach.reject.image',
  'images-unsupported': 'attach.reject.images.unsupported',
  'read-failed': 'attach.reject.read',
}

const BLOCK_REASON_KEYS: Readonly<Record<TurnFilesSubmitBlockReason, CopyKey>> = {
  'host-unsupported': 'attach.block.host',
  'read-only': 'attach.block.readonly',
  'permission-missing': 'attach.block.permission',
  'model-unsupported': 'attach.block.model',
  'images-unsupported': 'attach.block.images',
  'running-turn': 'attach.block.running',
  'target-busy': 'target.busy',
  'turn-ended': 'turn.ended',
  'continuation-pending': 'attach.block.continuation',
  'expected-model-missing': 'attach.block.model',
  'count-exceeded': 'attach.reject.count',
  'size-exceeded': 'attach.reject.size',
  'total-size-exceeded': 'attach.reject.total',
  'invalid-file': 'attach.reject.type',
}

export function attachUnavailableNoteKey(reason: TurnFilesCapabilityUnavailableReason | undefined): CopyKey {
  if (reason === 'read-only') return 'attach.readonly'
  if (reason === 'permission-missing') return 'attach.permission.missing'
  if (reason === 'model-unsupported') return 'attach.model.unsupported'
  return 'attach.unavailable'
}

function mediaBadgeLabel(mediaType: StagedTurnFile['mediaType']): string {
  if (mediaType === 'image/png') return 'PNG'
  if (mediaType === 'image/jpeg') return 'JPEG'
  return 'UTF-8'
}

export function ComposerFileTray({
  t,
  files,
  sendEvaluation,
  rejections,
  disabledPasteNames = [],
  pasteRejectionBlocked = false,
  reselectNotice,
  busy,
  onRemoveFile,
  onDismissNotices,
  onDismissReselectNotice,
}: {
  readonly t: Copy
  readonly files: readonly StagedTurnFile[]
  readonly sendEvaluation: TurnFilesSendEvaluation
  readonly rejections: readonly FileStageRejection[]
  readonly disabledPasteNames?: readonly string[]
  readonly pasteRejectionBlocked?: boolean
  readonly reselectNotice?: boolean
  readonly busy: boolean
  readonly onRemoveFile: (id: string) => void
  readonly onDismissNotices: () => void
  readonly onDismissReselectNotice?: () => void
}) {
  const pasteDisabledToastIdRef = useRef<string | undefined>(undefined)
  const lastPasteDisabledKeyRef = useRef<string>('')
  const rejectionToastIdRef = useRef<string | undefined>(undefined)
  const lastRejectionKeyRef = useRef<string>('')
  const blockToastIdRef = useRef<string | undefined>(undefined)
  const lastBlockKeyRef = useRef<string>('')

  const callbacksRef = useRef({ onDismissNotices, onDismissReselectNotice })
  callbacksRef.current = { onDismissNotices, onDismissReselectNotice }

  const disabledPasteText = disabledPasteNames.length > 0
    ? `${t('attach.paste.disabled')} (${disabledPasteNames.join(', ')})`
    : ''

  const rejectionParts: string[] = []
  if (rejections.length > 0) {
    rejectionParts.push(rejections.map(item => `${item.name}: ${t(REJECTION_REASON_KEYS[item.reason])}`).join(' · '))
  }
  if (pasteRejectionBlocked && disabledPasteNames.length === 0) {
    rejectionParts.push(t('attach.paste.blocked.note'))
  }
  const rejectionText = rejectionParts.join(' · ')
  const blockReason = files.length > 0 && !sendEvaluation.allowed ? sendEvaluation.blockReason : undefined

  // Non-critical reload reselect reminders are intentionally omitted from inline UI.
  useEffect(() => {
    if (reselectNotice && files.length === 0) {
      callbacksRef.current.onDismissReselectNotice?.()
    }
  }, [reselectNotice, files.length])

  useEffect(() => {
    if (!disabledPasteText) {
      if (pasteDisabledToastIdRef.current) {
        dismissToast(pasteDisabledToastIdRef.current)
        pasteDisabledToastIdRef.current = undefined
      }
      lastPasteDisabledKeyRef.current = ''
      return
    }
    if (lastPasteDisabledKeyRef.current === disabledPasteText) return
    if (pasteDisabledToastIdRef.current) dismissToast(pasteDisabledToastIdRef.current)
    lastPasteDisabledKeyRef.current = disabledPasteText
    pasteDisabledToastIdRef.current = pushToast({
      tone: 'warning',
      message: disabledPasteText,
      dedupeKey: `composer-files:paste-disabled:${disabledPasteText}`,
      onDismiss: () => callbacksRef.current.onDismissNotices(),
    })
  }, [disabledPasteText])

  useEffect(() => {
    if (!rejectionText) {
      if (rejectionToastIdRef.current) {
        dismissToast(rejectionToastIdRef.current)
        rejectionToastIdRef.current = undefined
      }
      lastRejectionKeyRef.current = ''
      return
    }
    if (lastRejectionKeyRef.current === rejectionText) return
    if (rejectionToastIdRef.current) dismissToast(rejectionToastIdRef.current)
    lastRejectionKeyRef.current = rejectionText
    rejectionToastIdRef.current = pushToast({
      tone: 'error',
      message: rejectionText,
      dedupeKey: `composer-files:rejected:${rejectionText}`,
      onDismiss: () => callbacksRef.current.onDismissNotices(),
    })
  }, [rejectionText])

  useEffect(() => {
    if (!blockReason) {
      if (blockToastIdRef.current) {
        dismissToast(blockToastIdRef.current)
        blockToastIdRef.current = undefined
      }
      lastBlockKeyRef.current = ''
      return
    }
    const blockMessage = t(BLOCK_REASON_KEYS[blockReason])
    if (lastBlockKeyRef.current === blockReason) return
    if (blockToastIdRef.current) dismissToast(blockToastIdRef.current)
    lastBlockKeyRef.current = blockReason
    blockToastIdRef.current = pushToast({
      tone: 'warning',
      message: blockMessage,
      dedupeKey: `composer-files:blocked:${blockReason}`,
    })
  }, [blockReason, t])

  useEffect(() => () => {
    if (pasteDisabledToastIdRef.current) dismissToast(pasteDisabledToastIdRef.current)
    if (rejectionToastIdRef.current) dismissToast(rejectionToastIdRef.current)
    if (blockToastIdRef.current) dismissToast(blockToastIdRef.current)
  }, [])

  if (files.length === 0) return null

  const incompatibleSet = new Set(sendEvaluation.incompatibleFileIds)

  return (
    <div className='cx-file-tray' role='region' aria-label={t('attach.tray.label')}>
      <div className='cx-file-staged-box'>
        <div className='cx-file-chips' role='list' aria-label={t('attach.files.label')}>
          {files.map(file => {
            const incompatible = incompatibleSet.has(file.id)
            return (
              <div
                key={file.id}
                role='listitem'
                className='cx-file-chip'
                data-incompatible={incompatible ? 'true' : undefined}
              >
                <span className='cx-file-badge'>{mediaBadgeLabel(file.mediaType)}</span>
                <span className='cx-file-name' title={file.name}>{file.name}</span>
                <span className='cx-file-size'>{formatByteSize(file.byteLength)}</span>
                <button
                  type='button'
                  className='cx-file-remove'
                  disabled={busy}
                  aria-label={`${t('attach.remove')} ${file.name}`}
                  title={`${t('attach.remove')} ${file.name}`}
                  onClick={() => onRemoveFile(file.id)}
                >
                  <span aria-hidden='true'>×</span>
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
