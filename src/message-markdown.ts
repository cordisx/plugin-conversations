import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import type { Root, RootContent } from 'mdast'

const MAX_MARKDOWN_LENGTH = 64_000
const SAFE_SCHEMES = new Set(['http', 'https', 'mailto'])

type SourceEdit = {
  readonly start: number
  readonly end: number
  readonly replacement: string
}

export type PreparedMessageMarkdown = {
  readonly renderAsMarkdown: boolean
  readonly source: string
}

/** Validate that a Markdown link destination uses only safe explicit protocols or an in-document anchor. */
export function isSafeMarkdownLinkUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim()
  if (!trimmed || /[\p{Cc}]/u.test(trimmed)) return false
  if (trimmed.startsWith('//')) return false
  if (trimmed.startsWith('#')) return true
  const schemeMatch = /^([a-z][a-z0-9+.-]*):/iu.exec(trimmed)
  if (!schemeMatch) return false
  return SAFE_SCHEMES.has(schemeMatch[1]!.toLowerCase())
}

function escapeHtmlText(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('!', '&#33;')
}

function escapeInlineMarkdown(text: string): string {
  return escapeHtmlText(text).replace(/[\\`*_{}[\]()#+.|~]/gu, ch => `\\${ch}`)
}

function collectPlainText(node: Root | RootContent): string {
  if ('value' in node && typeof node.value === 'string') return node.value
  if ('alt' in node && typeof node.alt === 'string') return node.alt
  if ('children' in node && Array.isArray(node.children)) {
    return node.children.map(child => collectPlainText(child as RootContent)).join('')
  }
  return ''
}

/**
 * Stabilize incomplete Markdown tokens during live streaming without mutating stored history:
 * - Closes unclosed fenced code blocks (``` or ~~~)
 * - Closes an unmatched trailing inline-code backtick run on the final line outside code fences
 */
export function stabilizeStreamingMarkdown(text: string): string {
  if (!text) return text
  const lines = text.split('\n')
  let openFenceChar: '`' | '~' | null = null
  let openFenceLen = 0

  for (const line of lines) {
    const trimmed = line.replace(/^[ ]{0,3}/u, '')
    if (openFenceChar === null) {
      const openMatch = /^(`{3,}|~{3,})([^\n]*)$/u.exec(trimmed)
      if (openMatch) {
        const marker = openMatch[1]!
        const info = openMatch[2] ?? ''
        // CommonMark: backtick info strings cannot contain backticks.
        if (marker[0] === '~' || !info.includes('`')) {
          openFenceChar = marker[0] as '`' | '~'
          openFenceLen = marker.length
        }
      }
    } else {
      const closeRe = openFenceChar === '`'
        ? new RegExp(`^\`{${openFenceLen},}[ \\t]*$`, 'u')
        : new RegExp(`^~{${openFenceLen},}[ \\t]*$`, 'u')
      if (closeRe.test(trimmed)) {
        openFenceChar = null
        openFenceLen = 0
      }
    }
  }

  if (openFenceChar !== null) {
    const suffix = text.endsWith('\n') ? '' : '\n'
    return `${text}${suffix}${openFenceChar.repeat(openFenceLen)}`
  }

  // Outside fenced blocks, balance an unclosed inline backtick run on the last line.
  const lastLine = lines.at(-1) ?? ''
  let pendingRun = 0
  let i = 0
  while (i < lastLine.length) {
    if (lastLine[i] === '`') {
      let len = 0
      while (i + len < lastLine.length && lastLine[i + len] === '`') len += 1
      if (pendingRun === 0) pendingRun = len
      else if (pendingRun === len) pendingRun = 0
      i += len
    } else {
      i += 1
    }
  }
  if (pendingRun > 0) {
    return `${text}${'`'.repeat(pendingRun)}`
  }
  return text
}

function parseGfmAst(source: string): Root {
  return fromMarkdown(source, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] })
}

function hasUnsafeAstNodes(root: Root): boolean {
  const stack: (Root | RootContent)[] = [root]
  while (stack.length > 0) {
    const node = stack.pop()!
    if (node.type === 'html' || node.type === 'image' || node.type === 'imageReference') return true
    if ((node.type === 'link' || node.type === 'definition') && !isSafeMarkdownLinkUrl(node.url)) return true
    if ('children' in node && Array.isArray(node.children)) {
      for (const child of node.children) stack.push(child as RootContent)
    }
  }
  return false
}

/**
 * Convert single soft line breaks inside `paragraph` nodes into CommonMark hard breaks (`  \n`)
 * so user-typed line breaks (including lines ending right after bare URLs) stay visually intact
 * while leaving blank-line paragraph breaks, fenced code blocks, inline code, tables, and
 * `[label](url)` link destinations untouched.
 */
function convertSingleLineBreaksToHardBreaks(source: string, root: Root): string {
  const excludedRanges: Array<{ readonly start: number; readonly end: number }> = []
  const paragraphRanges: Array<{ readonly start: number; readonly end: number }> = []

  const collect = (node: Root | RootContent, inExcludedContainer: boolean) => {
    const excluded = inExcludedContainer || node.type === 'code' || node.type === 'table' || node.type === 'html'
    if (excluded) return
    if (node.type === 'inlineCode') {
      const start = node.position?.start.offset
      const end = node.position?.end.offset
      if (start !== undefined && end !== undefined) excludedRanges.push({ start, end })
      return
    }
    if (node.type === 'paragraph') {
      const start = node.position?.start.offset
      const end = node.position?.end.offset
      if (start !== undefined && end !== undefined) paragraphRanges.push({ start, end })
    }
    if (node.type === 'link') {
      const start = node.position?.start.offset
      const end = node.position?.end.offset
      if (start !== undefined && end !== undefined) {
        const raw = source.slice(start, end)
        // Only exclude explicit markdown `[label](url)` destination segments; bare autolinks may end right before `\n`.
        if (raw.startsWith('[') && raw.includes('](')) {
          excludedRanges.push({ start, end })
          return
        }
      }
    }
    if ('children' in node && Array.isArray(node.children)) {
      for (const child of node.children) collect(child as RootContent, false)
    }
  }

  collect(root, false)
  if (paragraphRanges.length === 0) return source

  const edits: SourceEdit[] = []
  const isExcluded = (idx: number) => excludedRanges.some(r => idx >= r.start && idx < r.end)

  for (const para of paragraphRanges) {
    for (let i = para.start; i < para.end; i += 1) {
      if (source[i] !== '\n') continue
      if (isExcluded(i)) continue
      const prev = i > 0 ? source[i - 1] : ''
      const prev2 = i > 1 ? source[i - 2] : ''
      const next = i + 1 < source.length ? source[i + 1] : ''
      if (prev === '\n' || prev === '\r' || next === '\n' || next === '\r') continue
      if (prev === '\\' || (prev === ' ' && prev2 === ' ')) continue
      edits.push({ start: i, end: i + 1, replacement: '  \n' })
    }
  }

  if (edits.length === 0) return source
  edits.sort((a, b) => b.start - a.start)
  let out = source
  let lastStart = Infinity
  for (const edit of edits) {
    if (edit.end > lastStart) continue
    out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end)
    lastStart = edit.start
  }
  return out
}

/**
 * Prepare chat Markdown for the public Host `MarkdownViewer`:
 * - Neutralizes raw HTML, Markdown image/media fetches, and untrusted link protocols
 *   while preserving tables, nested lists, blockquotes, safe links, and fenced code blocks.
 * - Optionally stabilizes unclosed streaming tokens while a turn is in progress.
 * - Optionally preserves single soft line breaks inside paragraphs (used for user-authored bubbles).
 * - Fails closed to literal plain text if any unsafe AST construct remains after rewriting.
 */
export function prepareSafeMessageMarkdown(
  rawText: string,
  options?: { readonly streaming?: boolean; readonly preserveLineBreaks?: boolean },
): PreparedMessageMarkdown {
  if (!rawText || rawText.length > MAX_MARKDOWN_LENGTH) {
    return { renderAsMarkdown: false, source: rawText }
  }
  const stabilized = options?.streaming ? stabilizeStreamingMarkdown(rawText) : rawText
  if (stabilized.length > MAX_MARKDOWN_LENGTH + 64) {
    return { renderAsMarkdown: false, source: rawText }
  }

  try {
    const root = parseGfmAst(stabilized)
    const edits: SourceEdit[] = []
    let unrewritable = false

    const visit = (node: Root | RootContent) => {
      if (unrewritable) return
      if (node.type === 'code' || node.type === 'inlineCode') return

      const start = node.position?.start.offset
      const end = node.position?.end.offset

      if (node.type === 'html') {
        if (start === undefined || end === undefined) {
          unrewritable = true
          return
        }
        edits.push({ start, end, replacement: escapeHtmlText(stabilized.slice(start, end)) })
        return
      }

      if (node.type === 'image' || node.type === 'imageReference') {
        if (start === undefined || end === undefined) {
          unrewritable = true
          return
        }
        const alt = node.alt?.trim()
        const replacement = alt ? `\\[${escapeInlineMarkdown(alt)}\\]` : '\\[image\\]'
        edits.push({ start, end, replacement })
        return
      }

      if (node.type === 'definition') {
        if (!isSafeMarkdownLinkUrl(node.url)) {
          if (start === undefined || end === undefined) {
            unrewritable = true
            return
          }
          edits.push({ start, end, replacement: '' })
        }
        return
      }

      if (node.type === 'link' && !isSafeMarkdownLinkUrl(node.url)) {
        if (start === undefined || end === undefined) {
          unrewritable = true
          return
        }
        const label = collectPlainText(node).trim() || node.url.trim()
        edits.push({ start, end, replacement: escapeInlineMarkdown(label) })
        return
      }

      if ('children' in node && Array.isArray(node.children)) {
        for (const child of node.children) visit(child as RootContent)
      }
    }

    visit(root)
    if (unrewritable) return { renderAsMarkdown: false, source: rawText }

    let transformed = stabilized
    if (edits.length > 0) {
      edits.sort((a, b) => b.start - a.start)
      let lastStart = Infinity
      for (const edit of edits) {
        if (edit.end > lastStart) return { renderAsMarkdown: false, source: rawText }
        transformed = transformed.slice(0, edit.start) + edit.replacement + transformed.slice(edit.end)
        lastStart = edit.start
      }
    }

    if (options?.preserveLineBreaks) {
      const preBreakAst = parseGfmAst(transformed)
      transformed = convertSingleLineBreaksToHardBreaks(transformed, preBreakAst)
    }

    const verified = parseGfmAst(transformed)
    if (hasUnsafeAstNodes(verified)) {
      return { renderAsMarkdown: false, source: rawText }
    }
    return { renderAsMarkdown: true, source: transformed }
  } catch {
    return { renderAsMarkdown: false, source: rawText }
  }
}

/** True when chat text contains no raw HTML, media embeds, or unsafe link protocols as-is. */
export function canRenderMessageMarkdown(text: string): boolean {
  if (!text || text.length > MAX_MARKDOWN_LENGTH) return false
  try {
    return !hasUnsafeAstNodes(parseGfmAst(text))
  } catch {
    return false
  }
}
