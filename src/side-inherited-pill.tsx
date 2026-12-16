import { useState } from 'cordisx/react'
import type { Copy } from './locales.js'
import { writeTextToClipboard } from './session-menu-actions.js'
import type { Ref } from './session.js'
import './side-inherited-pill.css'

type ParsedInheritedDetails = {
  readonly parentUrl?: string
  readonly parentJsonCliCommand?: string
  readonly parentJsonApiPath?: string
  readonly parentRef?: Ref
  readonly remainingText: string
}

function isSafeLinkUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  if (trimmed.startsWith('/')) return true
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function parseSideInheritedContextBody(rawBody: string): ParsedInheritedDetails {
  const lines = rawBody.split(/\r?\n/u)
  let parentUrl: string | undefined
  let parentJsonCliCommand: string | undefined
  let parentJsonApiPath: string | undefined
  let parentRef: Ref | undefined
  const remaining: string[] = []

  for (const line of lines) {
    const trimmed = line.trim()
    if (!parentUrl && trimmed.startsWith('原对话链接：')) {
      const candidate = trimmed.slice('原对话链接：'.length).trim()
      if (isSafeLinkUrl(candidate)) {
        parentUrl = candidate
        continue
      }
    }
    if (!parentJsonCliCommand && trimmed.startsWith('完整对话 JSON 查询命令：')) {
      const candidate = trimmed.slice('完整对话 JSON 查询命令：'.length).trim()
      if (candidate) {
        parentJsonCliCommand = candidate
        continue
      }
    }
    if (!parentJsonApiPath && trimmed.startsWith('Control Plane HTTP JSON 接口：')) {
      const candidate = trimmed.slice('Control Plane HTTP JSON 接口：'.length).trim()
      if (candidate) {
        parentJsonApiPath = candidate
        continue
      }
    }
    if (!parentRef && trimmed.startsWith('原始会话标识：')) {
      const m = /providerId=([^,\s]+)\s*,\s*remoteSessionId=(.+)$/u.exec(trimmed)
      if (m?.[1] && m[2]) {
        parentRef = { providerId: m[1].trim(), remoteSessionId: m[2].trim() }
      }
    }
    remaining.push(line)
  }

  return {
    ...(parentUrl ? { parentUrl } : {}),
    ...(parentJsonCliCommand ? { parentJsonCliCommand } : {}),
    ...(parentJsonApiPath ? { parentJsonApiPath } : {}),
    ...(parentRef ? { parentRef } : {}),
    remainingText: remaining.join('\n').trim(),
  }
}

export function SideInheritedContextFold({
  header,
  body,
  t,
  onOpenParentSession,
}: {
  readonly header: string
  readonly body: string
  readonly t: Copy
  readonly onOpenParentSession?: (ref: Ref) => void
}) {
  const [copiedCmd, setCopiedCmd] = useState(false)
  const details = parseSideInheritedContextBody(body)

  const handleCopyCmd = () => {
    if (!details.parentJsonCliCommand) return
    void writeTextToClipboard(details.parentJsonCliCommand)
      .then(() => {
        setCopiedCmd(true)
        setTimeout(() => setCopiedCmd(false), 1600)
      })
      .catch(() => {})
  }

  return (
    <details className='cx-side-inherited-pill' data-side-inherited-fold='true'>
      <summary className='cx-side-inherited-pill-summary'>
        <svg className='cx-side-inherited-pill-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
          <path
            d='M6.5 9.5L9.5 6.5M5.25 7.5L4.1 8.65a2.5 2.5 0 0 0 3.54 3.54L8.8 11.04M10.75 8.5l1.15-1.15a2.5 2.5 0 0 0-3.54-3.54L7.2 4.96'
            stroke='currentColor'
            strokeWidth='1.35'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
        </svg>
        <span className='cx-side-inherited-pill-label'>{t('side.conv.inherited.bubble.label')}</span>
      </summary>
      <div className='cx-side-inherited-pill-body'>
        <div className='cx-side-inherited-pill-header'>{header}</div>
        {(details.parentUrl || details.parentJsonCliCommand || details.parentJsonApiPath || details.parentRef) && (
          <div className='cx-side-inherited-pill-refs'>
            {details.parentUrl && (
              <div className='cx-side-inherited-pill-ref-row'>
                <span className='cx-side-inherited-pill-ref-label'>{t('side.conv.context.parent.url')}</span>
                <a
                  className='cx-side-inherited-pill-link'
                  href={details.parentUrl}
                  target='_blank'
                  rel='noopener noreferrer'
                  data-side-parent-url-link='true'
                >
                  {details.parentUrl}
                </a>
                {details.parentRef && onOpenParentSession && (
                  <button
                    type='button'
                    className='cx-side-inherited-pill-btn'
                    data-side-open-parent='true'
                    onClick={() => onOpenParentSession(details.parentRef!)}
                  >
                    {t('side.conv.inherited.open.parent')}
                  </button>
                )}
              </div>
            )}
            {details.parentJsonCliCommand && (
              <div className='cx-side-inherited-pill-ref-row'>
                <span className='cx-side-inherited-pill-ref-label'>{t('side.conv.context.json.query')}</span>
                <code className='cx-side-inherited-pill-code' data-side-parent-json-cmd='true'>
                  {details.parentJsonCliCommand}
                </code>
                <button
                  type='button'
                  className='cx-side-inherited-pill-btn'
                  data-side-copy-json-cmd='true'
                  onClick={handleCopyCmd}
                >
                  {copiedCmd ? t('side.conv.inherited.copied') : t('side.conv.inherited.copy.cmd')}
                </button>
              </div>
            )}
            {details.parentJsonApiPath && (
              <div className='cx-side-inherited-pill-ref-row'>
                <span className='cx-side-inherited-pill-ref-label'>API</span>
                <code className='cx-side-inherited-pill-code' data-side-parent-api-path='true'>
                  {details.parentJsonApiPath}
                </code>
              </div>
            )}
          </div>
        )}
        {details.remainingText && <pre className='cx-side-inherited-pill-pre'>{details.remainingText}</pre>}
      </div>
    </details>
  )
}
