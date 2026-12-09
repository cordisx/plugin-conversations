import type { Copy, CopyKey } from './locales.js'
import {
  attachmentExtensionBadge,
  classifyAttachmentKind,
  formatAttachmentSize,
  type StagedAttachmentError,
  type StagedAttachmentErrorReason,
  type StagedAttachmentFileKind,
  type StagedAttachmentItem,
} from './staged-attachments.js'
import './staged-attachment-chips.css'

const STAGED_ERROR_KEYS: Readonly<Record<StagedAttachmentErrorReason, CopyKey>> = {
  'invalid-name': 'attach.staged.error.name',
  'empty-file': 'attach.staged.error.empty',
  'file-too-large': 'attach.staged.error.size',
  'total-too-large': 'attach.staged.error.total',
  'count-limit': 'attach.staged.error.count',
  'upload-failed': 'attach.staged.error.upload',
}

function AttachmentSpinnerIcon() {
  return (
    <svg className='cx-staged-spinner' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <circle cx='8' cy='8' r='5.5' stroke='currentColor' strokeOpacity='0.24' strokeWidth='1.75' />
      <path d='M8 2.5A5.5 5.5 0 0 1 13.5 8' stroke='currentColor' strokeWidth='1.75' strokeLinecap='round' />
    </svg>
  )
}

function AttachmentKindIcon({ kind }: { readonly kind: StagedAttachmentFileKind }) {
  if (kind === 'image') {
    return (
      <svg className='cx-staged-file-icon' viewBox='0 0 18 18' fill='none' aria-hidden='true'>
        <rect x='2.5' y='3' width='13' height='12' rx='2' stroke='currentColor' strokeWidth='1.4' />
        <circle cx='6.5' cy='7' r='1.2' fill='currentColor' />
        <path
          d='M3.5 13L7.2 9.4L9.6 11.6L12 9.2L14.5 12'
          stroke='currentColor'
          strokeWidth='1.35'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    )
  }
  if (kind === 'code') {
    return (
      <svg className='cx-staged-file-icon' viewBox='0 0 18 18' fill='none' aria-hidden='true'>
        <path
          d='M6.5 5.5L3 9L6.5 12.5M11.5 5.5L15 9L11.5 12.5M10 4.5L8 13.5'
          stroke='currentColor'
          strokeWidth='1.45'
          strokeLinecap='round'
          strokeLinejoin='round'
        />
      </svg>
    )
  }
  if (kind === 'archive') {
    return (
      <svg className='cx-staged-file-icon' viewBox='0 0 18 18' fill='none' aria-hidden='true'>
        <rect x='3' y='3.5' width='12' height='11' rx='2' stroke='currentColor' strokeWidth='1.4' />
        <path d='M9 3.5V14.5M7.5 6H10.5M7.5 8.5H10.5M7.5 11H10.5' stroke='currentColor' strokeWidth='1.3' />
      </svg>
    )
  }
  if (kind === 'pdf') {
    return (
      <svg className='cx-staged-file-icon' viewBox='0 0 18 18' fill='none' aria-hidden='true'>
        <path
          d='M4.5 2.75H10.5L13.5 5.75V14.25C13.5 14.8 13.05 15.25 12.5 15.25H4.5C3.95 15.25 3.5 14.8 3.5 14.25V3.75C3.5 3.2 3.95 2.75 4.5 2.75Z'
          stroke='currentColor'
          strokeWidth='1.4'
          strokeLinejoin='round'
        />
        <path d='M6 10.5H11.5M6 12.75H9.5' stroke='currentColor' strokeWidth='1.35' strokeLinecap='round' />
      </svg>
    )
  }
  return (
    <svg className='cx-staged-file-icon' viewBox='0 0 18 18' fill='none' aria-hidden='true'>
      <path
        d='M4.5 2.75H10.25L13.5 6V14.25C13.5 14.8 13.05 15.25 12.5 15.25H4.5C3.95 15.25 3.5 14.8 3.5 14.25V3.75C3.5 3.2 3.95 2.75 4.5 2.75Z'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinejoin='round'
      />
      <path d='M10 2.75V6.25H13.5' stroke='currentColor' strokeWidth='1.35' strokeLinejoin='round' />
    </svg>
  )
}

function CloseChipIcon() {
  return (
    <svg className='cx-staged-remove-icon' viewBox='0 0 12 12' fill='none' aria-hidden='true'>
      <path d='M3 3L9 9M9 3L3 9' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' />
    </svg>
  )
}

export function StagedAttachmentChips({
  t,
  items,
  errors,
  dragActive = false,
  busy = false,
  onRemove,
  onDismissErrors,
}: {
  readonly t: Copy
  readonly items: readonly StagedAttachmentItem[]
  readonly errors: readonly StagedAttachmentError[]
  readonly dragActive?: boolean
  readonly busy?: boolean
  readonly onRemove: (localId: string) => void
  readonly onDismissErrors: () => void
}) {
  if (items.length === 0 && errors.length === 0 && !dragActive) return null

  return (
    <div className='cx-staged-attachments' contentEditable={false} suppressContentEditableWarning>
      {dragActive && (
        <div className='cx-staged-drop-banner' role='status'>
          <span>{t('attach.staged.drop.hint')}</span>
        </div>
      )}

      {items.length > 0 && (
        <div className='cx-staged-chips' role='list' aria-label={t('attach.staged.list')}>
          {items.map(item => {
            const isUploading = item.status === 'uploading'
            const name = isUploading ? item.name : item.attachment.name
            const mediaType = isUploading ? item.mediaType : item.attachment.mediaType
            const size = isUploading ? item.size : item.attachment.size
            const isImage = isUploading ? item.isImage : item.attachment.isImage
            const stagedPath = isUploading ? undefined : item.attachment.path
            const kind = classifyAttachmentKind(mediaType, name)
            const extBadge = attachmentExtensionBadge(name, mediaType)
            const tooltip = stagedPath
              ? `${name}\n${t('attach.staged.path.label')}: ${stagedPath}`
              : name
            const removeLabel = isUploading
              ? `${t('attach.staged.cancel')} ${name}`
              : `${t('attach.staged.remove')} ${name}`

            return (
              <div
                key={item.localId}
                role='listitem'
                className='cx-staged-chip'
                data-uploading={isUploading ? 'true' : undefined}
                data-attachment-kind={kind}
                data-staged-path={stagedPath}
                title={tooltip}
              >
                <span className='cx-staged-thumb-wrap' data-file-kind={kind}>
                  {isUploading
                    ? <AttachmentSpinnerIcon />
                    : isImage && item.previewUrl
                    ? <img className='cx-staged-thumb-img' src={item.previewUrl} alt='' />
                    : <AttachmentKindIcon kind={kind} />}
                </span>
                <span className='cx-staged-meta'>
                  <span className='cx-staged-name'>{name}</span>
                  <span className='cx-staged-sub'>
                    {isUploading
                      ? <span>{t('attach.staged.uploading.file')}</span>
                      : (
                        <>
                          {!isImage && <span className='cx-staged-ext'>{extBadge}</span>}
                          <span>{formatAttachmentSize(size)}</span>
                        </>
                      )}
                  </span>
                </span>
                <button
                  type='button'
                  className='cx-staged-remove'
                  disabled={busy && !isUploading}
                  aria-label={removeLabel}
                  title={removeLabel}
                  onClick={() => onRemove(item.localId)}
                >
                  <CloseChipIcon />
                </button>
              </div>
            )
          })}
        </div>
      )}

      {errors.length > 0 && (
        <div className='cx-staged-error' role='alert'>
          <span className='cx-staged-error-text'>
            {errors.map(err => {
              const reasonText = t(STAGED_ERROR_KEYS[err.reason])
              return err.detail && err.reason === 'upload-failed'
                ? `${err.name}: ${reasonText} (${err.detail})`
                : `${err.name}: ${reasonText}`
            }).join(' · ')}
          </span>
          <button
            type='button'
            className='cx-staged-error-dismiss'
            onClick={onDismissErrors}
          >
            {t('attach.staged.dismiss')}
          </button>
        </div>
      )}
    </div>
  )
}

export function ComposerStagedAttachments({
  t,
  controller,
  busy = false,
}: {
  readonly t: Copy
  readonly controller: {
    readonly stagedAttachments?: readonly StagedAttachmentItem[]
    readonly stagedErrors?: readonly StagedAttachmentError[]
    readonly dragActive?: boolean
    readonly removeStagedAttachment?: (localId: string) => void
    readonly dismissStagedErrors?: () => void
  }
  readonly busy?: boolean
}) {
  return (
    <StagedAttachmentChips
      t={t}
      items={controller.stagedAttachments ?? []}
      errors={controller.stagedErrors ?? []}
      dragActive={Boolean(controller.dragActive)}
      busy={busy}
      onRemove={controller.removeStagedAttachment ?? (() => {})}
      onDismissErrors={controller.dismissStagedErrors ?? (() => {})}
    />
  )
}
