import type { CodexParsedComment } from './codex-structured-comments.js'

const ANNOTATION_HEADER_RE = /(?:^|\n)[ \t]*\[(?:用户批注|User annotation)\][ \t]*(?:\n|$)/iu
const SESSION_META_RE = /^(?:会话|Session)[ \t]*:/iu
const MESSAGE_META_RE = /^(?:消息|Message)[ \t]*:[ \t]*(.*)$/iu
const ORIGIN_META_RE = /^(?:来源|Origin)[ \t]*:[ \t]*(.*)$/iu
const EXCERPT_META_RE = /^(?:原文摘录|Excerpt)[ \t]*:/iu
const BLOCK_DIVIDER_RE = /\n[ \t]*---[ \t]*\n/u

function deriveTargetBadgeFromMessageMeta(rawValue: string | undefined): string {
  if (!rawValue) return '批注'
  const lower = rawValue.toLowerCase()
  if (rawValue.includes('用户') || lower.startsWith('user')) return '用户'
  if (rawValue.includes('助手') || lower.startsWith('assistant')) return '助手'
  return '批注'
}

/**
 * Parse CordisX-formatted `[用户批注]` / `[User annotation]` history envelopes into clean
 * structured comments so raw session/turn/item UUIDs and occurrence context never leak into
 * user message bubbles.
 */
export function parseCordisxUserAnnotations(text: string): {
  readonly comments: readonly CodexParsedComment[]
  readonly requestText: string
} | undefined {
  const headerMatch = ANNOTATION_HEADER_RE.exec(text)
  if (!headerMatch) return undefined

  const beforeHeader = text.slice(0, headerMatch.index).trim()
  const afterHeader = text.slice(headerMatch.index + headerMatch[0].length)
  if (!afterHeader.trim()) return undefined

  const rawBlocks = afterHeader.split(BLOCK_DIVIDER_RE).map(block => block.trim()).filter(Boolean)
  if (rawBlocks.length === 0) return undefined

  const comments: CodexParsedComment[] = []
  let sawStructuredBlock = false

  for (let i = 0; i < rawBlocks.length; i += 1) {
    const lines = rawBlocks[i]!.split('\n')
    let targetBadge = '批注'
    let originLabel: string | undefined
    let hasMeta = false
    let inExcerpt = false
    const quoteLines: string[] = []
    const commentLines: string[] = []

    for (const rawLine of lines) {
      const trimmed = rawLine.trim()
      if (SESSION_META_RE.test(trimmed)) {
        hasMeta = true
        inExcerpt = false
        continue
      }
      const msgMatch = MESSAGE_META_RE.exec(trimmed)
      if (msgMatch) {
        hasMeta = true
        inExcerpt = false
        targetBadge = deriveTargetBadgeFromMessageMeta(msgMatch[1]?.trim())
        continue
      }
      const originMatch = ORIGIN_META_RE.exec(trimmed)
      if (originMatch) {
        hasMeta = true
        inExcerpt = false
        originLabel = originMatch[1]?.trim() || undefined
        continue
      }
      if (EXCERPT_META_RE.test(trimmed)) {
        hasMeta = true
        inExcerpt = true
        continue
      }
      if (inExcerpt && /^>[ \t]?/u.test(rawLine)) {
        quoteLines.push(rawLine.replace(/^>[ \t]?/u, ''))
        continue
      }
      if (inExcerpt && trimmed === '' && commentLines.length === 0) {
        inExcerpt = false
        continue
      }
      if (trimmed.startsWith('>')) {
        hasMeta = true
        quoteLines.push(rawLine.replace(/^[ \t]*>[ \t]?/u, ''))
        continue
      }
      inExcerpt = false
      commentLines.push(rawLine)
    }

    if (hasMeta) sawStructuredBlock = true
    const quotedExcerpt = quoteLines.join('\n').trim() || undefined
    const blockComment = commentLines.join('\n').trim()
    if (!quotedExcerpt && !blockComment) continue

    const isSingleEchoCase = rawBlocks.length === 1 && !blockComment && Boolean(beforeHeader)
    comments.push({
      id: `user-annotation-${i + 1}`,
      targetBadge,
      ...(originLabel ? { targetDetail: originLabel } : {}),
      ...(quotedExcerpt ? { quotedExcerpt } : {}),
      text: blockComment || (isSingleEchoCase ? beforeHeader : quotedExcerpt!),
    })
  }

  if (!sawStructuredBlock || comments.length === 0) return undefined
  return {
    comments,
    requestText: beforeHeader,
  }
}
