import { type InlineSpan, parseMarkdownBlocksForCard } from './message-share-layout.js'
import { parseMessage } from './prefix.js'

export type SelectableChatMessage = {
  readonly id: string
  readonly turnId: string
  readonly turnIndex: number
  readonly role: 'user' | 'assistant' | 'system'
  readonly text: string
  readonly timestamp?: string
  readonly modelLabel?: string
  readonly isDelegated?: boolean
  /** Explicit third-party platform source caption (omitted for own-platform messages). */
  readonly externalSource?: string
}

export type MessageBatchExportMeta = {
  readonly sessionTitle: string
  readonly runtimeLabel?: string
  readonly modelLabel?: string
  /** Optional conversation deep-link URL rendered as a scannable QR code on the share card. */
  readonly sessionUrl?: string
}

export type MessageExportFormat = 'md' | 'json' | 'html' | 'png'
export type MessageExportTheme = 'dark' | 'light'

export type BatchQuoteDraft = {
  readonly role: 'user' | 'assistant'
  readonly text: string
  readonly turnId: string
  readonly messageId: string
}

export type CleanedMessageText = {
  readonly text: string
  readonly isDelegated: boolean
  readonly delegatedBadge?: string
}

export type SelectedMessagesJsonExport = {
  readonly schemaVersion: 1
  readonly exportedAt: string
  readonly session: {
    readonly title: string
    readonly runtimeLabel?: string
    readonly modelLabel?: string
  }
  readonly messageCount: number
  readonly messages: readonly {
    readonly id: string
    readonly turnId: string
    readonly turnIndex: number
    readonly role: 'user' | 'assistant' | 'system'
    readonly text: string
    readonly timestamp?: string
    readonly modelLabel?: string
    readonly isDelegated?: boolean
  }[]
}

const DELEGATED_PREFIX = '[CordisX delegated input'
const DELEGATED_BADGE_LABEL = '委派输入'
const DEFAULT_SESSION_TITLE = '未命名对话'
const DEFAULT_FILENAME_SLUG = 'cordisx-chat'
const MAX_FILENAME_SLUG_CHARS = 48

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatExportTimestamp(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${
    pad2(date.getMinutes())
  }`
}

function formatFilenameTimestamp(date: Date): string {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(date.getHours())}${
    pad2(date.getMinutes())
  }`
}

function sliceWellFormedUtf16(value: string, maxUnits: number): string {
  let end = Math.min(value.length, Math.max(0, maxUnits))
  while (end > 0) {
    const code = value.charCodeAt(end - 1)
    if (code >= 0xd800 && code <= 0xdbff) {
      end -= 1
      continue
    }
    break
  }
  return value.slice(0, end)
}

/**
 * Scan a leading `[CordisX delegated input {...}]` (or `[CordisX delegated input]`) envelope
 * using a balanced-brace JSON scanner so nested objects or `]` inside strings are handled safely.
 */
function stripDelegatedPrefix(input: string): { readonly stripped: boolean; readonly body: string } {
  const trimmedStart = input.trimStart()
  if (!trimmedStart.toLowerCase().startsWith(DELEGATED_PREFIX.toLowerCase())) {
    return { stripped: false, body: input }
  }

  let cursor = DELEGATED_PREFIX.length
  while (cursor < trimmedStart.length && /\s/u.test(trimmedStart[cursor]!)) cursor += 1

  if (cursor < trimmedStart.length && trimmedStart[cursor] === '{') {
    let depth = 0
    let inString = false
    let escaped = false
    let closedBrace = false

    for (; cursor < trimmedStart.length; cursor += 1) {
      const ch = trimmedStart[cursor]!
      if (inString) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"') {
        inString = true
      } else if (ch === '{') {
        depth += 1
      } else if (ch === '}') {
        depth -= 1
        if (depth === 0) {
          cursor += 1
          closedBrace = true
          break
        }
      }
    }

    if (!closedBrace) return { stripped: false, body: input }
    while (cursor < trimmedStart.length && /\s/u.test(trimmedStart[cursor]!)) cursor += 1
  }

  if (cursor >= trimmedStart.length || trimmedStart[cursor] !== ']') {
    return { stripped: false, body: input }
  }

  const remainder = trimmedStart.slice(cursor + 1).replace(/^[ \t]*\n{0,2}/u, '')
  return { stripped: true, body: remainder }
}

/**
 * Clean noisy internal `[CordisX delegated input {...}]` envelopes (and valid `@cordisx/message/`
 * origin wrappers) while preserving code blocks and marking delegated messages cleanly.
 */
export function cleanDelegatedMessageText(rawText: string, isDelegated?: boolean): CleanedMessageText {
  const normalized = (rawText ?? '').replace(/\r\n/gu, '\n')
  const unwrappedOrigin = normalized.startsWith('@cordisx/message/')
    ? (() => {
      const parsed = parseMessage(normalized)
      return parsed.metadata ? parsed.body.replace(/\r\n/gu, '\n') : normalized
    })()
    : normalized

  const delegated = stripDelegatedPrefix(unwrappedOrigin)
  const finalDelegated = Boolean(isDelegated || delegated.stripped)
  return {
    text: delegated.body,
    isDelegated: finalDelegated,
    ...(finalDelegated ? { delegatedBadge: DELEGATED_BADGE_LABEL } : {}),
  }
}

export function roleDisplayLabel(role: SelectableChatMessage['role']): string {
  if (role === 'user') return '用户'
  if (role === 'system') return '系统'
  return '助手'
}

export function formatSelectedMessagesMarkdown(
  messages: readonly SelectableChatMessage[],
  meta: MessageBatchExportMeta,
): string {
  const title = meta.sessionTitle.trim() || DEFAULT_SESSION_TITLE
  const metaParts = [
    meta.runtimeLabel?.trim(),
    meta.modelLabel?.trim(),
    `${messages.length} 条消息`,
    formatExportTimestamp(),
  ].filter((part): part is string => Boolean(part))

  const lines: string[] = [`# ${title}`, '', `> ${metaParts.join(' · ')}`]
  if (messages.length === 0) {
    lines.push('', '_未选择任何消息_')
    return `${lines.join('\n')}\n`
  }

  const sections = messages.map(message => {
    const cleaned = cleanDelegatedMessageText(message.text, message.isDelegated)
    const headerParts: string[] = [roleDisplayLabel(message.role)]
    if (cleaned.delegatedBadge) headerParts.push(`\`${cleaned.delegatedBadge}\``)
    const msgModel = message.modelLabel?.trim()
    if (msgModel && msgModel !== meta.modelLabel?.trim()) headerParts.push(msgModel)
    const timestamp = message.timestamp?.trim()
    if (timestamp) headerParts.push(timestamp)
    return `### ${headerParts.join(' · ')}\n\n${cleaned.text.trimEnd()}`
  })

  lines.push('', sections.join('\n\n---\n\n'))
  return `${lines.join('\n')}\n`
}

export function formatSelectedMessagesJson(
  messages: readonly SelectableChatMessage[],
  meta: MessageBatchExportMeta,
): string {
  const title = meta.sessionTitle.trim() || DEFAULT_SESSION_TITLE
  const runtimeLabel = meta.runtimeLabel?.trim() || undefined
  const modelLabel = meta.modelLabel?.trim() || undefined

  const payload: SelectedMessagesJsonExport = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    session: {
      title,
      ...(runtimeLabel ? { runtimeLabel } : {}),
      ...(modelLabel ? { modelLabel } : {}),
    },
    messageCount: messages.length,
    messages: messages.map(message => {
      const cleaned = cleanDelegatedMessageText(message.text, message.isDelegated)
      const timestamp = message.timestamp?.trim() || undefined
      const msgModel = message.modelLabel?.trim() || undefined
      return {
        id: message.id,
        turnId: message.turnId,
        turnIndex: message.turnIndex,
        role: message.role,
        text: cleaned.text,
        ...(timestamp ? { timestamp } : {}),
        ...(msgModel ? { modelLabel: msgModel } : {}),
        ...(cleaned.isDelegated ? { isDelegated: true } : {}),
      }
    }),
  }

  return `${JSON.stringify(payload, null, 2)}\n`
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;')
}

function renderSafeSpansHtml(spans: readonly InlineSpan[]): string {
  return spans
    .map(span => {
      const safe = escapeHtml(span.text)
      if (span.kind === 'code') return `<code class="inline-code">${safe}</code>`
      if (span.kind === 'bold') return `<strong>${safe}</strong>`
      return safe
    })
    .join('')
}

function renderSafeMarkdownBodyHtml(rawBody: string): string {
  const blocks = parseMarkdownBlocksForCard(rawBody)
  const html: string[] = []
  let i = 0

  while (i < blocks.length) {
    const block = blocks[i]!
    if (block.kind === 'code') {
      const safeLang = /^[a-zA-Z0-9_+#.-]{1,24}$/u.test(block.lang) ? block.lang : ''
      const langHeader = safeLang ? `<div class="code-lang">${escapeHtml(safeLang)}</div>` : ''
      html.push(`<div class="code-wrap">${langHeader}<pre><code>${escapeHtml(block.code)}</code></pre></div>`)
      i += 1
      continue
    }
    if (block.kind === 'heading') {
      const level = Math.min(6, block.level + 2)
      html.push(`<h${level} class="md-heading">${renderSafeSpansHtml(block.spans)}</h${level}>`)
      i += 1
      continue
    }
    if (block.kind === 'blockquote') {
      html.push(`<blockquote class="md-quote">${renderSafeSpansHtml(block.spans)}</blockquote>`)
      i += 1
      continue
    }
    if (block.kind === 'list-item') {
      const ordered = /^\d+\.$/u.test(block.marker)
      const tag = ordered ? 'ol' : 'ul'
      const items: string[] = []
      while (i < blocks.length && blocks[i]!.kind === 'list-item') {
        const current = blocks[i]!
        if (current.kind !== 'list-item') break
        if (/^\d+\.$/u.test(current.marker) !== ordered) break
        items.push(`<li>${renderSafeSpansHtml(current.spans)}</li>`)
        i += 1
      }
      html.push(`<${tag} class="md-list">${items.join('')}</${tag}>`)
      continue
    }
    html.push(`<p class="md-p">${renderSafeSpansHtml(block.spans)}</p>`)
    i += 1
  }

  return html.join('\n')
}

export function formatSelectedMessagesHtml(
  messages: readonly SelectableChatMessage[],
  meta: MessageBatchExportMeta,
  theme: MessageExportTheme = 'dark',
): string {
  const resolvedTheme: MessageExportTheme = theme === 'light' ? 'light' : 'dark'
  const title = meta.sessionTitle.trim() || DEFAULT_SESSION_TITLE
  const subtitleParts = [
    meta.runtimeLabel?.trim(),
    meta.modelLabel?.trim(),
    `${messages.length} 条消息`,
    formatExportTimestamp(),
  ].filter((part): part is string => Boolean(part))

  const cardsHtml = messages
    .map(message => {
      const cleaned = cleanDelegatedMessageText(message.text, message.isDelegated)
      const roleClass = message.role === 'user'
        ? 'msg-user'
        : message.role === 'system'
        ? 'msg-system'
        : 'msg-assistant'
      const metaBits = [
        `<span class="role-pill">${escapeHtml(roleDisplayLabel(message.role))}</span>`,
        cleaned.delegatedBadge ? `<span class="badge-delegated">${escapeHtml(cleaned.delegatedBadge)}</span>` : '',
        message.modelLabel?.trim() ? `<span class="meta-chip">${escapeHtml(message.modelLabel.trim())}</span>` : '',
        message.timestamp?.trim() ? `<span class="meta-chip">${escapeHtml(message.timestamp.trim())}</span>` : '',
      ].filter(Boolean)
      return `<article class="msg-card ${roleClass}"><header class="msg-head">${
        metaBits.join('')
      }</header><div class="msg-body">${renderSafeMarkdownBodyHtml(cleaned.text)}</div></article>`
    })
    .join('\n')

  const p = resolvedTheme === 'dark'
    ? {
      bg: '#0f1117',
      surface: '#181b24',
      border: '#2a3040',
      text: '#e6eaf2',
      muted: '#94a3b8',
      userBg: '#1e3a5f',
      userBorder: '#2d5386',
      assistantBg: '#1d2230',
      systemBg: '#232030',
      codeBg: '#0d1017',
      codeBorder: '#283044',
      inlineBg: '#262d3f',
      accent: '#60a5fa',
    }
    : {
      bg: '#f8fafc',
      surface: '#ffffff',
      border: '#e2e8f0',
      text: '#0f172a',
      muted: '#64748b',
      userBg: '#eff6ff',
      userBorder: '#bfdbfe',
      assistantBg: '#ffffff',
      systemBg: '#f5f3ff',
      codeBg: '#f1f5f9',
      codeBorder: '#cbd5e1',
      inlineBg: '#e2e8f0',
      accent: '#2563eb',
    }

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${resolvedTheme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — CordisX</title>
<style>
  :root { color-scheme: ${resolvedTheme}; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px 16px 48px; background: ${p.bg}; color: ${p.text}; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif; line-height: 1.65; }
  .deck { max-width: 780px; margin: 0 auto; background: ${p.surface}; border: 1px solid ${p.border}; border-radius: 16px; padding: 28px 28px 22px; }
  .deck-header { padding-bottom: 18px; margin-bottom: 20px; border-bottom: 1px solid ${p.border}; }
  .brand-row { display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 600; letter-spacing: 0.04em; color: ${p.accent}; margin-bottom: 8px; }
  .brand-dot { width: 10px; height: 10px; border-radius: 3px; background: ${p.accent}; display: inline-block; }
  h1 { margin: 0 0 6px; font-size: 22px; line-height: 1.35; word-break: break-word; }
  .subtitle { margin: 0; font-size: 13px; color: ${p.muted}; }
  .messages { display: flex; flex-direction: column; gap: 14px; }
  .msg-card { border-radius: 12px; padding: 14px 16px; border: 1px solid ${p.border}; background: ${p.assistantBg}; break-inside: avoid; }
  .msg-user { background: ${p.userBg}; border-color: ${p.userBorder}; margin-left: 36px; }
  .msg-system { background: ${p.systemBg}; }
  .msg-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 12px; }
  .role-pill { font-weight: 600; color: ${p.text}; }
  .badge-delegated { padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 600; background: ${p.inlineBg}; color: ${p.accent}; }
  .meta-chip { color: ${p.muted}; }
  .msg-body { font-size: 14px; word-break: break-word; }
  .md-p { margin: 0 0 8px; } .md-p:last-child { margin-bottom: 0; }
  .md-heading { margin: 10px 0 6px; font-size: 15px; line-height: 1.4; }
  .md-list { margin: 4px 0 8px; padding-left: 20px; } .md-list li { margin: 2px 0; }
  .md-quote { margin: 6px 0; padding: 4px 12px; border-left: 3px solid ${p.accent}; color: ${p.muted}; }
  .inline-code { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12.5px; padding: 1px 5px; border-radius: 4px; background: ${p.inlineBg}; }
  .code-wrap { margin: 8px 0; border: 1px solid ${p.codeBorder}; border-radius: 8px; background: ${p.codeBg}; overflow: hidden; }
  .code-lang { padding: 4px 10px; font-size: 11px; color: ${p.muted}; border-bottom: 1px solid ${p.codeBorder}; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  .code-wrap pre { margin: 0; padding: 10px 12px; overflow-x: auto; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12.5px; line-height: 1.55; }
  .deck-footer { margin-top: 22px; padding-top: 14px; border-top: 1px solid ${p.border}; font-size: 12px; color: ${p.muted}; text-align: center; }
  @media print {
    body { background: #ffffff; color: #0f172a; padding: 0; }
    .deck { border: none; max-width: 100%; padding: 0; background: #ffffff; }
    .msg-card { border-color: #cbd5e1; background: #ffffff; }
    .msg-user { background: #eff6ff; border-color: #bfdbfe; }
    .code-wrap { background: #f8fafc; border-color: #cbd5e1; }
  }
</style>
</head>
<body>
  <main class="deck">
    <header class="deck-header">
      <div class="brand-row"><span class="brand-dot"></span><span>CORDISX</span></div>
      <h1>${escapeHtml(title)}</h1>
      <p class="subtitle">${escapeHtml(subtitleParts.join(' · '))}</p>
    </header>
    <section class="messages">
${cardsHtml || '      <p class="subtitle">未选择任何消息</p>'}
    </section>
    <footer class="deck-footer">Generated by CordisX · ${messages.length} messages</footer>
  </main>
</body>
</html>
`
}

export function buildExportFilename(
  sessionTitle: string,
  count: number,
  ext: MessageExportFormat,
  now: Date = new Date(),
): string {
  const safeCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0
  const cleaned = sessionTitle
    .replace(/[\x00-\x1f\x7f]/gu, '')
    .replace(/[\\/:*?"<>|]+/gu, ' ')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/-+/gu, '-')
    .replace(/^[-_.]+|[-_.]+$/gu, '')
  const slug = sliceWellFormedUtf16(cleaned, MAX_FILENAME_SLUG_CHARS).replace(/-+$/gu, '') || DEFAULT_FILENAME_SLUG
  return `${slug}-${safeCount}msgs-${formatFilenameTimestamp(now)}.${ext}`
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return
  }
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = filename
  anchor.rel = 'noopener'
  anchor.style.display = 'none'
  document.body?.appendChild(anchor)
  try {
    anchor.click()
  } finally {
    anchor.remove()
    setTimeout(() => {
      if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(objectUrl)
    }, 1000)
  }
}

/** Write-only clipboard export (never reads clipboard). Returns true when written, false otherwise. */
export async function copySelectedMessagesToClipboard(
  messages: readonly SelectableChatMessage[],
  meta: MessageBatchExportMeta,
): Promise<boolean> {
  const clipboard = globalThis.navigator?.clipboard
  if (!clipboard || typeof clipboard.writeText !== 'function') {
    return false
  }
  const markdown = formatSelectedMessagesMarkdown(messages, meta)
  try {
    await clipboard.writeText(markdown)
    return true
  } catch {
    return false
  }
}

/** Build structured quote drafts for immutable composer quote chips or New Chat seeding. */
export function buildBatchQuoteDrafts(messages: readonly SelectableChatMessage[]): readonly BatchQuoteDraft[] {
  const drafts: BatchQuoteDraft[] = []
  for (const message of messages) {
    const cleaned = cleanDelegatedMessageText(message.text, message.isDelegated)
    const text = cleaned.text.trim()
    if (!text) continue
    drafts.push({
      role: message.role === 'user' ? 'user' : 'assistant',
      text,
      turnId: message.turnId,
      messageId: message.id,
    })
  }
  return drafts
}
