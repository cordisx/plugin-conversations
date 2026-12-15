import { useEffect, useRef, useState } from 'cordisx/react'
import { Button, Icon } from 'cordisx/ui'
import { SelectedCheck } from './brand-icons.js'
import { HostLoadingState } from './host-loading-state.js'
import { ComposerPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import { CopyIcon, DeleteTrashIcon, JsonBracesIcon } from './message-action-icons.js'
import {
  buildShareSessionCacheKey,
  cacheShareUrl,
  createSessionShare,
  deriveShareJsonUrl,
  isActiveShareRecord,
  isLoopbackOrigin,
  listSessionShares,
  pruneCachedShareUrlsForSession,
  readCachedShareUrlMap,
  removeCachedShareUrl,
  resolveShareRecordJsonUrl,
  resolveShareRecordUrl,
  revokeSessionShare,
  type ShareRecordPublic,
} from './session-principal.js'
import { writeTextPromiseToClipboard, writeTextToClipboard } from './session-menu-actions.js'
import type { Ref } from './session.js'
import './session-share-popover.css'

const TTL_OPTIONS = [
  { key: 'share.ttl.24h', value: 86400 },
  { key: 'share.ttl.7d', value: 604800 },
  { key: 'share.ttl.30d', value: 2592000 },
  { key: 'share.ttl.never', value: null },
] as const

type TtlValue = (typeof TTL_OPTIONS)[number]['value']

export function formatShareExpiry(expiresAt: string | null | undefined, t: Copy, nowMs = Date.now()): string {
  if (!expiresAt) return t('share.expiry.never')
  const expMs = Date.parse(expiresAt)
  if (!Number.isFinite(expMs)) return t('share.expiry.never')
  const remainingMs = expMs - nowMs
  if (remainingMs <= 3_600_000) return t('share.expiry.soon')
  const remainingHours = Math.ceil(remainingMs / 3_600_000)
  if (remainingHours < 24) {
    return t('share.expiry.hours', { n: remainingHours }).replace('{n}', String(remainingHours))
  }
  const remainingDays = Math.max(1, Math.ceil(remainingMs / 86_400_000))
  return t('share.expiry.days', { n: remainingDays }).replace('{n}', String(remainingDays))
}

export function formatShareCreatedAt(createdAt: string): string {
  const ms = Date.parse(createdAt)
  if (!Number.isFinite(ms)) return createdAt
  const d = new Date(ms)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const min = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${min}`
}

export type SessionSharePopoverProps = {
  readonly t: Copy
  readonly sessionRef: Ref
  readonly sessionTitle?: string
  readonly hasInternalLink: boolean
  readonly onCopyInternalLink?: () => Promise<boolean>
  readonly live: () => boolean
  readonly onFeedback: (message: string) => void
  readonly fetchFn?: typeof fetch
  readonly writeClipboard?: (text: string) => Promise<void>
}

export function SessionSharePopover({
  t,
  sessionRef,
  sessionTitle,
  hasInternalLink,
  onCopyInternalLink,
  live,
  onFeedback,
  fetchFn,
  writeClipboard = writeTextToClipboard,
}: SessionSharePopoverProps) {
  const [open, setOpen] = useState(false)
  const [ttlSeconds, setTtlSeconds] = useState<TtlValue>(604800)
  const [allowLiveStream, setAllowLiveStream] = useState(true)
  const [shares, setShares] = useState<readonly ShareRecordPublic[]>([])
  const [publicOrigin, setPublicOrigin] = useState<string | null>(null)
  const [loadingList, setLoadingList] = useState(false)
  const [listLoaded, setListLoaded] = useState(false)
  const [creating, setCreating] = useState(false)
  const [revokingId, setRevokingId] = useState<string | undefined>(undefined)
  const [copiedShareId, setCopiedShareId] = useState<string | undefined>(undefined)
  const [copiedJsonShareId, setCopiedJsonShareId] = useState<string | undefined>(undefined)
  const [cachedUrls, setCachedUrls] = useState<Record<string, string>>(() => readCachedShareUrlMap())
  const [internalCopied, setInternalCopied] = useState(false)
  const [generated, setGenerated] = useState<
    { readonly shareId: string; readonly url: string; readonly jsonUrl?: string } | undefined
  >(undefined)
  const [generatedCopied, setGeneratedCopied] = useState(false)
  const [generatedJsonCopied, setGeneratedJsonCopied] = useState(false)
  const [manualCopyHint, setManualCopyHint] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([])

  const scheduleTimer = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timersRef.current = timersRef.current.filter(item => item !== id)
      if (mountedRef.current && live()) fn()
    }, ms)
    timersRef.current.push(id)
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      for (const id of timersRef.current) clearTimeout(id)
      timersRef.current = []
    }
  }, [])

  // Reset per-session state when switching conversations.
  useEffect(() => {
    loadSeqRef.current += 1
    setOpen(false)
    setShares([])
    setPublicOrigin(null)
    setListLoaded(false)
    setGenerated(undefined)
    setGeneratedCopied(false)
    setGeneratedJsonCopied(false)
    setManualCopyHint(false)
    setCopiedShareId(undefined)
    setCopiedJsonShareId(undefined)
    setInternalCopied(false)
    setErrorMessage('')
  }, [sessionRef.providerId, sessionRef.remoteSessionId])

  const loadShares = (opts?: { readonly silent?: boolean }) => {
    const seq = ++loadSeqRef.current
    if (!opts?.silent) {
      setLoadingList(true)
      setErrorMessage('')
    }
    void listSessionShares(sessionRef, fetchFn)
      .then(result => {
        if (seq !== loadSeqRef.current || !mountedRef.current || !live()) return
        const activeShares = result.shares.filter(item => isActiveShareRecord(item))
        setShares(activeShares)
        setCachedUrls(
          pruneCachedShareUrlsForSession(
            buildShareSessionCacheKey(sessionRef),
            new Set(activeShares.map(item => item.shareId)),
          ),
        )
        setPublicOrigin(result.publicOrigin)
        setErrorMessage('')
        setListLoaded(true)
      })
      .catch(() => {
        if (seq !== loadSeqRef.current || !mountedRef.current || !live()) return
        if (!opts?.silent) setErrorMessage(t('share.error.load'))
        setListLoaded(true)
      })
      .finally(() => {
        if (seq === loadSeqRef.current && mountedRef.current) setLoadingList(false)
      })
  }

  useEffect(() => {
    if (!open) return
    loadShares()
    const onReconnected = () => {
      if (mountedRef.current && live()) loadShares({ silent: true })
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('cordisx:reconnected', onReconnected)
    }
    return () => {
      loadSeqRef.current += 1
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('cordisx:reconnected', onReconnected)
      }
    }
  }, [open, sessionRef.providerId, sessionRef.remoteSessionId, fetchFn])

  const handleCopyInternal = async () => {
    if (!onCopyInternalLink) return
    const ok = await onCopyInternalLink()
    if (!ok || !mountedRef.current || !live()) return
    setInternalCopied(true)
    scheduleTimer(() => setInternalCopied(false), 1800)
  }

  const handleCreateShare = async () => {
    if (creating) return
    // Invalidate any earlier in-flight GET /api/shares so a slow/failing load cannot
    // overwrite the newly created share or stamp a stale load error on top of it.
    loadSeqRef.current += 1
    setCreating(true)
    setErrorMessage('')
    setManualCopyHint(false)
    const createPromise = createSessionShare(
      {
        providerId: sessionRef.providerId,
        remoteSessionId: sessionRef.remoteSessionId,
        ...(sessionTitle?.trim() ? { title: sessionTitle.trim() } : {}),
        ttlSeconds,
        allowLiveStream,
      },
      fetchFn,
    )
    const copyPromise = writeClipboard === writeTextToClipboard
      ? writeTextPromiseToClipboard(createPromise.then(created => created.url))
      : createPromise.then(created => writeClipboard(created.url))
    void copyPromise.catch(() => {})
    try {
      const created = await createPromise
      if (!mountedRef.current || !live()) return
      setErrorMessage('')
      const resolvedJsonUrl = created.jsonUrl ?? created.share.jsonUrl ?? deriveShareJsonUrl(created.url)
      const createdWithUrl: ShareRecordPublic = {
        ...created.share,
        url: created.share.url ?? created.url,
        ...(resolvedJsonUrl ? { jsonUrl: resolvedJsonUrl } : {}),
      }
      setShares(prev => [createdWithUrl, ...prev.filter(item => item.shareId !== created.share.shareId)])
      setCachedUrls(cacheShareUrl(created.share.shareId, created.url, buildShareSessionCacheKey(sessionRef)))
      setGenerated({
        shareId: created.share.shareId,
        url: created.url,
        ...(resolvedJsonUrl ? { jsonUrl: resolvedJsonUrl } : {}),
      })
      setGeneratedJsonCopied(false)
      try {
        await copyPromise
        if (!mountedRef.current || !live()) return
        setGeneratedCopied(true)
        setManualCopyHint(false)
        onFeedback(t('share.created.copied'))
      } catch {
        if (!mountedRef.current || !live()) return
        setGeneratedCopied(false)
        setManualCopyHint(true)
        onFeedback(t('share.created.manual'))
      }
    } catch {
      if (mountedRef.current && live()) setErrorMessage(t('share.error.create'))
    } finally {
      if (mountedRef.current && live()) setCreating(false)
    }
  }

  const handleRecopyGenerated = async () => {
    if (!generated) return
    setErrorMessage('')
    try {
      await writeClipboard(generated.url)
      if (!mountedRef.current || !live()) return
      setGeneratedCopied(true)
      setManualCopyHint(false)
      onFeedback(t('share.created.copied'))
    } catch {
      if (mountedRef.current && live()) {
        setGeneratedCopied(false)
        setManualCopyHint(true)
      }
    }
  }

  const handleRecopyGeneratedJson = async () => {
    const jsonUrl = generated?.jsonUrl ?? deriveShareJsonUrl(generated?.url)
    if (!jsonUrl) return
    setErrorMessage('')
    try {
      await writeClipboard(jsonUrl)
      if (!mountedRef.current || !live()) return
      setGeneratedJsonCopied(true)
      setManualCopyHint(false)
      scheduleTimer(() => setGeneratedJsonCopied(false), 1800)
      onFeedback(t('share.copied.json'))
    } catch {
      if (mountedRef.current && live()) onFeedback(t('clipboard.unavailable'))
    }
  }

  const handleCopyRowShare = async (shareId: string, url: string) => {
    setErrorMessage('')
    try {
      await writeClipboard(url)
      if (!mountedRef.current || !live()) return
      setCopiedShareId(shareId)
      scheduleTimer(() => setCopiedShareId(cur => (cur === shareId ? undefined : cur)), 1800)
      onFeedback(t('share.copied.link'))
    } catch {
      if (mountedRef.current && live()) onFeedback(t('clipboard.unavailable'))
    }
  }

  const handleCopyRowShareJson = async (shareId: string, jsonUrl: string) => {
    setErrorMessage('')
    try {
      await writeClipboard(jsonUrl)
      if (!mountedRef.current || !live()) return
      setCopiedJsonShareId(shareId)
      scheduleTimer(() => setCopiedJsonShareId(cur => (cur === shareId ? undefined : cur)), 1800)
      onFeedback(t('share.copied.json'))
    } catch {
      if (mountedRef.current && live()) onFeedback(t('clipboard.unavailable'))
    }
  }

  const handleRevoke = async (shareId: string) => {
    if (revokingId) return
    loadSeqRef.current += 1
    setRevokingId(shareId)
    setErrorMessage('')
    try {
      await revokeSessionShare(shareId, fetchFn)
      if (!mountedRef.current || !live()) return
      setShares(prev => prev.filter(item => item.shareId !== shareId))
      setCachedUrls(removeCachedShareUrl(shareId))
      setCopiedShareId(cur => (cur === shareId ? undefined : cur))
      setCopiedJsonShareId(cur => (cur === shareId ? undefined : cur))
      setGenerated(prev => {
        if (prev?.shareId === shareId) {
          setGeneratedCopied(false)
          setGeneratedJsonCopied(false)
          setManualCopyHint(false)
          return undefined
        }
        return prev
      })
      onFeedback(t('share.revoked'))
    } catch {
      if (mountedRef.current && live()) setErrorMessage(t('share.error.revoke'))
    } finally {
      if (mountedRef.current && live()) setRevokingId(undefined)
    }
  }

  const showLoopbackHint = listLoaded && isLoopbackOrigin(publicOrigin)

  return (
    <ComposerPopover
      open={open}
      onOpenChange={setOpen}
      placement='bottom'
      align='end'
      role='dialog'
      aria-label={t('share.title')}
      className='cx-share-popover'
      trigger={
        <Button
          variant='ghost'
          presentation='icon'
          className='cx-header-quick-btn'
          data-header-action='copy-link'
          data-share-popover='true'
          data-active={open ? 'true' : undefined}
          aria-label={t('share.title')}
          title={t('share.title')}
          aria-haspopup='dialog'
          aria-expanded={open}
          onClick={() => setOpen(cur => !cur)}
        >
          <Icon name='host:link' className='cx-btn-icon' aria-hidden='true' />
        </Button>
      }
      content={
        <div className='cx-share-panel'>
          {hasInternalLink && onCopyInternalLink && (
            <>
              <button
                type='button'
                className='cx-share-internal-btn'
                data-share-action='copy-internal-link'
                onClick={() => void handleCopyInternal()}
              >
                <span className='cx-share-internal-left'>
                  <Icon name='host:link' className='cx-share-internal-icon' aria-hidden='true' />
                  <span>{t('share.copy.internal')}</span>
                </span>
                {internalCopied && (
                  <span className='cx-share-copied-pill' data-internal-copied='true'>
                    <SelectedCheck />
                    <span>{t('share.copied')}</span>
                  </span>
                )}
              </button>
              <div className='cx-share-divider' role='separator' />
            </>
          )}

          <div className='cx-share-section'>
            <div className='cx-share-section-title'>{t('share.anonymous.section')}</div>

            <div className='cx-share-ttl-group' role='radiogroup' aria-label={t('share.ttl.label')}>
              {TTL_OPTIONS.map(option => {
                const selected = ttlSeconds === option.value
                return (
                  <button
                    key={option.key}
                    type='button'
                    role='radio'
                    aria-checked={selected}
                    className='cx-share-ttl-chip'
                    data-active={selected ? 'true' : undefined}
                    data-ttl={option.value === null ? 'never' : String(option.value)}
                    onClick={() => setTtlSeconds(option.value)}
                  >
                    {t(option.key)}
                  </button>
                )
              })}
            </div>

            <label className='cx-share-toggle-row'>
              <span className='cx-share-toggle-label'>{t('share.live.toggle')}</span>
              <span className='cx-share-switch-wrap'>
                <input
                  type='checkbox'
                  className='cx-share-switch-input'
                  data-share-toggle='live-stream'
                  checked={allowLiveStream}
                  onChange={e => setAllowLiveStream(e.currentTarget.checked)}
                />
                <span className='cx-share-switch-track' aria-hidden='true'>
                  <span className='cx-share-switch-thumb' />
                </span>
              </span>
            </label>

            <button
              type='button'
              className='cx-share-create-btn'
              data-share-action='create-share'
              disabled={creating}
              onClick={() => void handleCreateShare()}
            >
              {creating ? t('share.creating') : t('share.create.button')}
            </button>

            {generated && (
              <div className='cx-share-generated-box' data-share-generated='true'>
                <div className='cx-share-generated-head'>
                  <code className='cx-share-url-text' title={generated.url}>{generated.url}</code>
                  <div className='cx-share-item-actions'>
                    <button
                      type='button'
                      className='cx-share-row-icon-btn'
                      data-share-action='recopy-generated'
                      data-share-row-copied={generatedCopied ? 'true' : undefined}
                      aria-label={t('share.copy.url')}
                      title={generatedCopied ? t('share.copied') : t('share.copy.url')}
                      onClick={() => void handleRecopyGenerated()}
                    >
                      {generatedCopied ? <SelectedCheck /> : <CopyIcon className='cx-share-row-icon' />}
                    </button>
                    <button
                      type='button'
                      className='cx-share-row-icon-btn'
                      data-share-action='recopy-generated-json'
                      data-share-json-copied={generatedJsonCopied ? 'true' : undefined}
                      aria-label={t('share.copy.json')}
                      title={generatedJsonCopied ? t('share.copied.json') : t('share.copy.json')}
                      onClick={() => void handleRecopyGeneratedJson()}
                    >
                      {generatedJsonCopied ? <SelectedCheck /> : <JsonBracesIcon className='cx-share-row-icon' />}
                    </button>
                  </div>
                </div>
                {generatedCopied && (
                  <div className='cx-share-generated-status' data-share-copied-badge='true'>
                    <SelectedCheck />
                    <span>{t('share.copied')}</span>
                  </div>
                )}
              </div>
            )}

            {manualCopyHint && generated && (
              <p className='cx-share-manual-hint' role='status' data-share-manual-hint='true'>
                {t('share.created.manual')}
              </p>
            )}

            {showLoopbackHint && (
              <p className='cx-share-loopback-hint' data-loopback-hint='true'>
                {t('share.loopback.hint')}
              </p>
            )}

            {errorMessage && (
              <p className='cx-share-error' role='alert'>
                {errorMessage}
              </p>
            )}
          </div>

          <div className='cx-share-divider' role='separator' />

          <div className='cx-share-section'>
            <div className='cx-share-section-title'>{t('share.active.section')}</div>
            {loadingList && !listLoaded
              ? (
                <HostLoadingState
                  variant='inline'
                  size='sm'
                  label={t('share.active.loading')}
                  delayed
                  fallback={<p className='cx-share-empty'>{t('share.active.loading')}</p>}
                />
              )
              : shares.length === 0
              ? <p className='cx-share-empty' data-share-empty='true'>{t('share.active.empty')}</p>
              : (
                <ul className='cx-share-list' data-share-list='true'>
                  {shares.map(item => {
                    const isRevoking = revokingId === item.shareId
                    const isRowCopied = copiedShareId === item.shareId
                    const isRowJsonCopied = copiedJsonShareId === item.shareId
                    const rowUrl = resolveShareRecordUrl(item, cachedUrls)
                    const rowJsonUrl = resolveShareRecordJsonUrl(item, cachedUrls)
                    return (
                      <li key={item.shareId} className='cx-share-item' data-share-id={item.shareId}>
                        <div className='cx-share-item-meta'>
                          <span className='cx-share-item-time'>{formatShareCreatedAt(item.createdAt)}</span>
                          <span className='cx-share-item-sep' aria-hidden='true'>·</span>
                          <span className='cx-share-item-expiry'>{formatShareExpiry(item.expiresAt, t)}</span>
                          <span
                            className='cx-share-item-tag'
                            data-share-live={item.allowLiveStream ? 'true' : 'false'}
                          >
                            {item.allowLiveStream ? t('share.tag.live') : t('share.tag.static')}
                          </span>
                        </div>
                        <div className='cx-share-item-actions'>
                          <button
                            type='button'
                            className='cx-share-row-icon-btn'
                            data-share-action='copy-row'
                            data-share-id={item.shareId}
                            data-share-row-copied={isRowCopied ? 'true' : undefined}
                            disabled={!rowUrl}
                            aria-label={t('share.copy.link.aria')}
                            title={rowUrl
                              ? (isRowCopied ? t('share.copied') : t('share.copy.url'))
                              : t('share.copy.legacy.unavailable')}
                            onClick={() => {
                              if (rowUrl) void handleCopyRowShare(item.shareId, rowUrl)
                            }}
                          >
                            {isRowCopied ? <SelectedCheck /> : <CopyIcon className='cx-share-row-icon' />}
                          </button>
                          <button
                            type='button'
                            className='cx-share-row-icon-btn'
                            data-share-action='copy-row-json'
                            data-share-id={item.shareId}
                            data-share-json-copied={isRowJsonCopied ? 'true' : undefined}
                            disabled={!rowJsonUrl}
                            aria-label={t('share.copy.json')}
                            title={rowJsonUrl
                              ? (isRowJsonCopied ? t('share.copied.json') : t('share.copy.json'))
                              : t('share.copy.legacy.unavailable')}
                            onClick={() => {
                              if (rowJsonUrl) void handleCopyRowShareJson(item.shareId, rowJsonUrl)
                            }}
                          >
                            {isRowJsonCopied ? <SelectedCheck /> : <JsonBracesIcon className='cx-share-row-icon' />}
                          </button>
                          <button
                            type='button'
                            className='cx-share-row-icon-btn cx-share-row-revoke-btn'
                            data-share-action='revoke'
                            data-share-id={item.shareId}
                            disabled={isRevoking}
                            aria-label={t('share.revoke.aria')}
                            title={isRevoking ? t('share.revoking') : t('share.revoke.tooltip')}
                            onClick={() => void handleRevoke(item.shareId)}
                          >
                            <DeleteTrashIcon className='cx-share-row-icon' />
                          </button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
          </div>
        </div>
      }
    />
  )
}
