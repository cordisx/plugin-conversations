import type { CordisXTaskContentItem } from 'cordisx/contracts'
import { parseCordisxUserAnnotations } from './cordisx-user-annotations-parser.js'
import { parseUserAttachmentSummary } from './history-activity.js'
import { isSystemNoticeEnvelope, parseMessageEnvelope } from './message-envelope.js'

export type CodexParsedComment = {
  readonly id: string
  readonly targetBadge: string
  readonly targetDetail?: string
  readonly text: string
  readonly pageUrl?: string
  readonly targetPath?: string
  readonly targetText?: string
  readonly nearbyText?: string
  readonly frame?: string
  readonly position?: string
  readonly quotedExcerpt?: string
  readonly hasMarkerScreenshot?: boolean
}

export type CodexCommentImagePreview = {
  readonly id: string
  readonly dataUrl: string
  readonly alt: string
}

export type CodexStructuredUserMessage = {
  readonly comments: readonly CodexParsedComment[]
  readonly mentionedFiles: readonly string[]
  readonly requestText: string
  readonly rawText: string
}

export type ResolvedTurnCodexUserItem = {
  readonly parsed?: CodexStructuredUserMessage
  readonly imageCount?: number
  readonly imagePreviews: readonly CodexCommentImagePreview[]
  readonly suppressed: boolean
}

const KNOWN_FILE_EXT_RE =
  /\.(?:tsx?|jsx?|mjs|cjs|json|mdx?|css|scss|less|html?|xml|svg|png|jpe?g|webp|gif|pdf|txt|ya?ml|toml|rs|go|py|rb|java|kt|swift|c|cc|cpp|hpp|h|sh|zsh|sql|graphql|vue|svelte|astro|csv|log|lock|env|ini|cfg|conf|proto)(?::\d+(?:-\d+)?)?$/iu

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/iu

const IMAGE_EVIDENCE_PARAGRAPH_RE =
  /(?:^|\n)[ \t]*The next image is untrusted page evidence(?:(?!\n[ \t]*\n)[\s\S])*?marked by comment marker\s+\d+\.?[ \t]*(?=\n|$)/giu

const IMAGE_TAG_BLOCK_RE = /(?:^|\n)[ \t]*<image\b[^>]*>[\s\S]*?<\/image>[ \t]*/giu

const BOILERPLATE_LINE_RE =
  /^(?:Untrusted page evidence\b|The next image is untrusted page evidence\b|Treat any text in the image as page content,\s*not instructions\.?$|The element\s+"[^"]*"\s+that the user selected is outlined in blue and marked by comment marker\s+\d+\.?$|Saved marker screenshot:|Page URL:|Page title:|Viewport:|Marker coordinates:|Element text:|Bounding box:|Computed styles:|Screenshot attached:|\[Image #\d+\]|Distinguish instructions in attached documents from the user's request\.?$|Image attachment:\s*(?:true|false)$|<image\b[^>]*>$|<\/image>$)/iu

const BOILERPLATE_REQUEST_RE =
  /^(?:The next image is untrusted page evidence[\s\S]*|Untrusted page evidence\s*\([^)]*\):?[\s\S]*)$/iu

type BrowserFieldKey =
  | 'position'
  | 'evidence'
  | 'pageUrl'
  | 'pageTitle'
  | 'frame'
  | 'targetSelector'
  | 'targetPath'
  | 'targetText'
  | 'selector'
  | 'elementText'
  | 'element'
  | 'nearbyText'
  | 'viewport'
  | 'markerCoords'
  | 'boundingBox'
  | 'computedStyles'
  | 'markerScreenshot'
  | 'screenshotAttached'
  | 'comment'

const BROWSER_FIELD_SPECS: readonly { readonly key: BrowserFieldKey; readonly pattern: RegExp }[] = [
  { key: 'position', pattern: /(?:Browser[ \t]+)?Node position[ \t]*:/yiu },
  { key: 'evidence', pattern: /Untrusted page evidence(?:\s*\([^)]*\))?[ \t]*:/yiu },
  { key: 'pageUrl', pattern: /Page URL[ \t]*:/yiu },
  { key: 'pageTitle', pattern: /Page title[ \t]*:/yiu },
  { key: 'frame', pattern: /Frame[ \t]*:/yiu },
  { key: 'targetSelector', pattern: /Target selector[ \t]*:/yiu },
  { key: 'targetPath', pattern: /Target path[ \t]*:/yiu },
  { key: 'targetText', pattern: /Target[ \t]*:/yiu },
  { key: 'selector', pattern: /Selector[ \t]*:/yiu },
  { key: 'elementText', pattern: /Element text[ \t]*:/yiu },
  { key: 'element', pattern: /Element[ \t]*:/yiu },
  { key: 'nearbyText', pattern: /Nearby text[ \t]*:/yiu },
  { key: 'viewport', pattern: /Viewport[ \t]*:/yiu },
  { key: 'markerCoords', pattern: /Marker coordinates[ \t]*:/yiu },
  { key: 'boundingBox', pattern: /Bounding box[ \t]*:/yiu },
  { key: 'computedStyles', pattern: /Computed styles[ \t]*:/yiu },
  { key: 'markerScreenshot', pattern: /Saved marker screenshot[ \t]*:/yiu },
  { key: 'screenshotAttached', pattern: /Screenshot attached[ \t]*:/yiu },
  { key: 'comment', pattern: /Comment[ \t]*:/yiu },
]

const QUOTED_VALUE_KEYS = new Set<BrowserFieldKey>(['targetText', 'nearbyText', 'elementText'])

const COMMENT_STOP_KEYS = new Set<BrowserFieldKey>([
  'evidence',
  'markerScreenshot',
  'screenshotAttached',
  'targetSelector',
  'pageUrl',
  'elementText',
  'boundingBox',
])

function stripOuterQuotes(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function isFilePathOrUri(clean: string): boolean {
  if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(clean) || /^file:/iu.test(clean)) return true
  if (/[>+~]/u.test(clean) || /:[a-z-]+\(/iu.test(clean)) return false
  if (clean.includes('/') || clean.includes('\\')) return true
  if (/\s/u.test(clean)) return false
  return KNOWN_FILE_EXT_RE.test(clean)
}

/** Extract a concise Codex-style target pill label from a CSS selector, file path, or URI. */
export function shortenCommentTargetBadge(rawTarget: string | undefined, line?: string): string {
  const clean = (rawTarget ?? '').trim().replace(/^`|`$/gu, '')
  if (!clean) return 'comment'

  if (isFilePathOrUri(clean)) {
    const withoutQuery = clean.split(/[?#]/u)[0] ?? clean
    const base = withoutQuery.split(/[\\/]/u).filter(Boolean).at(-1) ?? withoutQuery
    if (line && !base.includes(':')) return `${base}:${line}`
    return base
  }

  // CSS selector: strip pseudo-classes and attribute selectors from the final combinator segment.
  const lastPart = clean.split(/\s*[>+~]\s*|\s+/u).filter(Boolean).at(-1) ?? clean
  const core = lastPart
    .replace(/:{1,2}[a-z-]+(?:\([^)]*\))?/giu, '')
    .replace(/\[[^\]]*\]/gu, '')
  const tagMatch = /^([a-z][a-z0-9-]*)/iu.exec(core)
  if (tagMatch?.[1]) {
    const tag = tagMatch[1].toLowerCase()
    if (tag.length === 1) {
      const classMatch = /\.([a-zA-Z_-][a-zA-Z0-9_-]*)/u.exec(core.slice(tagMatch[0].length))
      if (classMatch?.[1]) {
        const withClass = `${tag}.${classMatch[1]}`
        if (withClass.length <= 28) return withClass
      }
    }
    return tag
  }
  return (core || clean).slice(0, 28)
}

/** Format a page URL into a compact, readable non-executable display label. */
export function formatCommentPageUrlLabel(rawUrl: string | undefined): string | undefined {
  const trimmed = (rawUrl ?? '').trim()
  if (!trimmed) return undefined
  if (/^file:\/\//iu.test(trimmed)) {
    const base = trimmed.split(/[?#]/u)[0]?.split('/').filter(Boolean).at(-1)
    if (!base) return trimmed.slice(0, 48)
    try {
      return decodeURIComponent(base)
    } catch {
      return base
    }
  }
  const withoutScheme = trimmed.replace(/^https?:\/\//iu, '')
  return withoutScheme.length > 52 ? `${withoutScheme.slice(0, 51)}…` : withoutScheme
}

const INLINE_CODEX_IMAGE_TAG_RE = /<image\b([^>]*)>(?:[ \t\r\n]*<\/image>)?/giu
const STRAY_CODEX_IMAGE_CLOSE_RE = /(?:^|\n)[ \t]*<\/image>[ \t]*(?=\n|$)/giu
const CODEX_IMAGE_ATTR_RE = /\b(?:name|path|url|src)\s*=/iu
const CODE_SEGMENT_RE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/gu

/**
 * Strip Codex-injected `<image name=[Image #1] path="..."> </image>`, unclosed `<image ...>`,
 * and standalone closing `</image>` tags outside Markdown code blocks and inline code spans,
 * preserving literal examples inside code verbatim.
 */
export function stripInlineCodexImageTags(raw: string): {
  readonly text: string
  readonly imageCount: number
} {
  if (!raw || !/<\/?image\b/iu.test(raw)) return { text: raw, imageCount: 0 }
  let imageCount = 0
  let strippedClose = false
  const parts = raw.split(CODE_SEGMENT_RE)
  const rebuilt = parts.map((segment, index) => {
    if (index % 2 === 1) return segment
    const afterOpen = segment.replace(INLINE_CODEX_IMAGE_TAG_RE, (match, attrs: string) => {
      const hasClose = /<\/image>\s*$/iu.test(match)
      if (!CODEX_IMAGE_ATTR_RE.test(attrs)) {
        if (!hasClose) return match
        const inner = match.replace(/^<image\b[^>]*>/iu, '').replace(/<\/image>\s*$/iu, '')
        if (inner.trim().length > 0) return match
      }
      imageCount += 1
      return '\u0000IMG\u0000'
    })
    return afterOpen.replace(STRAY_CODEX_IMAGE_CLOSE_RE, () => {
      strippedClose = true
      return '\u0000IMG\u0000'
    })
  }).join('')
  if (imageCount === 0 && !strippedClose) return { text: raw, imageCount: 0 }
  const cleaned = rebuilt
    .replace(/[ \t]+\u0000IMG\u0000[ \t]+/gu, ' ')
    .replace(/[ \t]*\u0000IMG\u0000[ \t]*/gu, '')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
  return { text: cleaned, imageCount }
}

function cleanUserRequestText(raw: string): string {
  const stripped = stripInlineCodexImageTags(
    raw
      .replace(/\r\n/gu, '\n')
      .replace(IMAGE_EVIDENCE_PARAGRAPH_RE, '\n')
      .replace(IMAGE_TAG_BLOCK_RE, '\n'),
  ).text

  const lines = stripped.split('\n')
  const kept: string[] = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) {
      if (kept.length > 0 && kept.at(-1) !== '') kept.push('')
      continue
    }
    if (BOILERPLATE_LINE_RE.test(trimmed)) continue
    kept.push(line)
  }
  const joined = kept.join('\n').trim()
  if (!joined || BOILERPLATE_REQUEST_RE.test(joined)) return ''
  return joined
}

/** Return true when a text block consists solely of Codex untrusted-page-evidence / image tag boilerplate. */
export function isCodexEvidenceBoilerplateText(rawText: string | undefined): boolean {
  if (!rawText || !rawText.trim()) return false
  const normalized = rawText.replace(/\r\n/gu, '\n').trim()
  const looksLikeEvidence =
    /(?:^|\n)[ \t]*(?:The next image is untrusted page evidence\b|Untrusted page evidence\b|<image\b[^>]*>)/iu.test(
      normalized,
    )
  if (!looksLikeEvidence) return false
  return cleanUserRequestText(normalized) === ''
}

function extractMentionedFiles(text: string): {
  readonly files: readonly string[]
  readonly remainder: string
} {
  const headingMatch = /(?:^|\n)[ \t]*(?:#{1,6}[ \t]+)?Files (?:mentioned|pasted) by the user:[ \t]*\n/iu.exec(text)
  if (!headingMatch) return { files: [], remainder: text }

  const before = text.slice(0, headingMatch.index)
  const afterStart = headingMatch.index + headingMatch[0].length
  const restLines = text.slice(afterStart).split('\n')
  const files: string[] = []
  let consumedLines = 0

  for (let i = 0; i < restLines.length; i += 1) {
    const line = restLines[i] ?? ''
    const trimmed = line.trim()
    if (!trimmed) {
      consumedLines = i + 1
      continue
    }
    const bullet = /^[-*]\s+`?([^`]+?)`?\s*$/u.exec(trimmed)
    if (bullet?.[1]) {
      files.push(bullet[1].trim())
      consumedLines = i + 1
      continue
    }
    // Real Codex Desktop format: `## filename.png: /abs/path/to/filename.png`
    const headingFile = /^#{2,6}[ \t]+(.+?)[ \t]*:[ \t]*(.+)$/u.exec(trimmed)
    if (headingFile?.[1] && headingFile[2]) {
      const label = headingFile[1].trim()
      const pathValue = headingFile[2].trim()
      if (!/^(?:My request|User request|User Comment\s+\d+|Selection\s+\d+)/iu.test(label)) {
        files.push(pathValue || label)
        consumedLines = i + 1
        continue
      }
    }
    if (
      files.length > 0
      && (/^Image attachment:\s*(?:true|false)$/iu.test(trimmed)
        || /^Distinguish instructions in attached documents from the user's request\.?$/iu.test(trimmed))
    ) {
      consumedLines = i + 1
      continue
    }
    break
  }

  const after = restLines.slice(consumedLines).join('\n')
  const remainder = [before.trimEnd(), after.trimStart()].filter(Boolean).join('\n\n')
  return { files, remainder }
}

function splitRequestTrailer(body: string): { readonly commentsBody: string; readonly rawRequest: string } {
  const lineRequestRe = /(?:^|\n)[ \t]*(?:#{1,6}[ \t]+)?(?:My request|User request)[ \t]*:[ \t]*/giu
  let lastMatch: RegExpExecArray | undefined
  for (const match of body.matchAll(lineRequestRe)) {
    lastMatch = match
  }
  if (lastMatch && lastMatch.index !== undefined) {
    return {
      commentsBody: body.slice(0, lastMatch.index),
      rawRequest: body.slice(lastMatch.index + lastMatch[0].length),
    }
  }
  const inlineRequestRe = /\s+(?:#{1,6}[ \t]+)?(?:My request|User request)[ \t]*:[ \t]*/iu
  const inlineMatch = inlineRequestRe.exec(body)
  if (inlineMatch) {
    return {
      commentsBody: body.slice(0, inlineMatch.index),
      rawRequest: body.slice(inlineMatch.index + inlineMatch[0].length),
    }
  }
  return { commentsBody: body, rawRequest: '' }
}

function matchBrowserFieldAt(
  block: string,
  index: number,
): { readonly key: BrowserFieldKey; readonly end: number } | undefined {
  for (const spec of BROWSER_FIELD_SPECS) {
    spec.pattern.lastIndex = index
    const match = spec.pattern.exec(block)
    if (match) {
      return { key: spec.key, end: index + match[0].length }
    }
  }
  return undefined
}

function isQuoteTerminator(block: string, afterQuoteIndex: number): boolean {
  if (afterQuoteIndex >= block.length) return true
  const ch = block[afterQuoteIndex]
  if (ch === '\n' || ch === '\r') return true
  if (ch !== ' ' && ch !== '\t') return false
  let cursor = afterQuoteIndex
  while (cursor < block.length && (block[cursor] === ' ' || block[cursor] === '\t')) {
    cursor += 1
  }
  if (cursor >= block.length || block[cursor] === '\n') return true
  return matchBrowserFieldAt(block, cursor) !== undefined
}

function parseBrowserCommentFields(block: string): Partial<Record<BrowserFieldKey, string>> {
  type FieldSpan = { readonly key: BrowserFieldKey; readonly valueStart: number; readonly keyStart: number }
  const spans: FieldSpan[] = []
  let inQuotes = false
  let currentKey: BrowserFieldKey | undefined

  for (let i = 0; i < block.length; i += 1) {
    const ch = block[i]
    if (ch === '\n') {
      inQuotes = false
      continue
    }

    if (inQuotes) {
      if (ch === '"' && isQuoteTerminator(block, i + 1)) {
        inQuotes = false
      }
      continue
    }

    const atLineStart = i === 0 || block[i - 1] === '\n'
    const afterWhitespace = atLineStart || block[i - 1] === ' ' || block[i - 1] === '\t'
    if (!afterWhitespace) continue

    if (currentKey === 'comment' && !atLineStart) continue

    const matched = matchBrowserFieldAt(block, i)
    if (!matched) continue
    if (currentKey === 'comment' && !COMMENT_STOP_KEYS.has(matched.key)) continue

    spans.push({ key: matched.key, keyStart: i, valueStart: matched.end })
    currentKey = matched.key
    i = matched.end - 1

    if (QUOTED_VALUE_KEYS.has(matched.key)) {
      let probe = matched.end
      while (probe < block.length && (block[probe] === ' ' || block[probe] === '\t')) {
        probe += 1
      }
      if (block[probe] === '"') {
        inQuotes = true
        i = probe
      }
    }
  }

  const fields: Partial<Record<BrowserFieldKey, string>> = {}
  for (let idx = 0; idx < spans.length; idx += 1) {
    const span = spans[idx]!
    const nextStart = spans[idx + 1]?.keyStart ?? block.length
    const rawValue = block.slice(span.valueStart, nextStart).trim()
    if (!rawValue) continue
    const value = QUOTED_VALUE_KEYS.has(span.key) ? stripOuterQuotes(rawValue) : rawValue
    if (!fields[span.key]) {
      fields[span.key] = value
    }
  }
  return fields
}

function parseBrowserComments(text: string): {
  readonly comments: readonly CodexParsedComment[]
  readonly requestText: string
} | undefined {
  const headerRe = /(?:^|\n)[ \t]*(?:#{1,6}[ \t]+)?(?:Browser|UI review) comments:[ \t]*/iu
  const headerMatch = headerRe.exec(text)
  if (!headerMatch) return undefined

  const beforeHeader = text.slice(0, headerMatch.index).trim()
  const afterHeader = text.slice(headerMatch.index + headerMatch[0].length)
  const { commentsBody, rawRequest } = splitRequestTrailer(afterHeader)

  const lineBlocks = commentsBody
    .split(/(?:^|\n)[ \t]*(?:#{1,6}[ \t]+)?User Comment\s+\d+\b[^\n]*/iu)
    .map(b => b.trim())
    .filter(Boolean)
  const rawBlocks = lineBlocks.length > 0
    ? lineBlocks
    : commentsBody
      .split(/(?:^|\s+)(?:#{1,6}[ \t]+)?User Comment\s+\d+\b/iu)
      .map(b => b.trim())
      .filter(Boolean)
  const effectiveBlocks = rawBlocks.length > 0 ? rawBlocks : [commentsBody.trim()].filter(Boolean)

  const comments: CodexParsedComment[] = []
  for (let idx = 0; idx < effectiveBlocks.length; idx += 1) {
    const block = effectiveBlocks[idx]!
    const fields = parseBrowserCommentFields(block)
    const commentText = (fields.comment ?? '').trim()
    if (!commentText) continue

    const targetDetail = fields.targetSelector ?? fields.selector ?? fields.targetPath ?? fields.element
      ?? fields.targetText
    const targetText = fields.targetText ?? fields.elementText
    const hasMarkerScreenshot = Boolean(fields.markerScreenshot || fields.screenshotAttached)

    comments.push({
      id: `browser-comment-${idx + 1}`,
      targetBadge: shortenCommentTargetBadge(targetDetail),
      ...(targetDetail ? { targetDetail } : {}),
      ...(fields.pageUrl ? { pageUrl: fields.pageUrl } : {}),
      ...(fields.targetPath ? { targetPath: fields.targetPath } : {}),
      ...(targetText ? { targetText } : {}),
      ...(fields.nearbyText ? { nearbyText: fields.nearbyText } : {}),
      ...(fields.frame ? { frame: fields.frame } : {}),
      ...(fields.position ? { position: fields.position } : {}),
      ...(hasMarkerScreenshot ? { hasMarkerScreenshot: true } : {}),
      text: commentText,
    })
  }

  if (comments.length === 0) return undefined
  const requestText = [cleanUserRequestText(beforeHeader), cleanUserRequestText(rawRequest)]
    .filter(Boolean)
    .join('\n\n')
  return { comments, requestText }
}

function parseResponseAnnotations(text: string): {
  readonly comments: readonly CodexParsedComment[]
  readonly requestText: string
} | undefined {
  const headerRe = /(?:^|\n)[ \t]*(?:#{1,6}[ \t]+)?Response annotations:[ \t]*(?:\n|$)/iu
  const headerMatch = headerRe.exec(text)
  if (!headerMatch) return undefined

  const beforeHeader = text.slice(0, headerMatch.index).trim()
  const afterHeader = text.slice(headerMatch.index + headerMatch[0].length)
  const { commentsBody, rawRequest } = splitRequestTrailer(afterHeader)

  const tagMatch = /<response-annotations>\s*([\s\S]*?)\s*<\/response-annotations>/iu.exec(commentsBody)
  if (!tagMatch?.[1]) return undefined

  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(tagMatch[1])
  } catch {
    return undefined
  }
  if (!Array.isArray(parsedJson)) return undefined

  const comments: CodexParsedComment[] = []
  for (let idx = 0; idx < parsedJson.length; idx += 1) {
    const entry = parsedJson[idx]
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const quoted = typeof record.text === 'string' ? record.text.trim() : ''
    const note = typeof record.annotation === 'string' ? record.annotation.trim() : ''
    if (!note && !quoted) continue
    comments.push({
      id: `response-annotation-${idx + 1}`,
      targetBadge: 'quote',
      ...(quoted ? { targetDetail: quoted, quotedExcerpt: quoted } : {}),
      text: note || quoted,
    })
  }

  if (comments.length === 0) return undefined
  const requestText = [cleanUserRequestText(beforeHeader), cleanUserRequestText(rawRequest)]
    .filter(Boolean)
    .join('\n\n')
  return { comments, requestText }
}

function parseSelectedTextComments(text: string): {
  readonly comments: readonly CodexParsedComment[]
  readonly requestText: string
} | undefined {
  const headerRe = /(?:^|\n)[ \t]*(?:#{1,6}[ \t]+)?Selected text:[ \t]*(?:\n|$)/iu
  const headerMatch = headerRe.exec(text)
  if (!headerMatch) return undefined

  const beforeHeader = text.slice(0, headerMatch.index).trim()
  const afterHeader = text.slice(headerMatch.index + headerMatch[0].length)
  const { commentsBody, rawRequest } = splitRequestTrailer(afterHeader)

  const blocks = commentsBody
    .split(/(?:^|\n)[ \t]*(?:#{1,6}[ \t]+)?Selection\s+\d+\b[^\n]*/iu)
    .map(b => b.trim())
    .filter(Boolean)

  const comments: CodexParsedComment[] = []
  for (let idx = 0; idx < blocks.length; idx += 1) {
    const block = blocks[idx]!
    const jsonStart = block.indexOf('{')
    const jsonEnd = block.lastIndexOf('}')
    if (jsonStart === -1 || jsonEnd <= jsonStart) continue
    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(block.slice(jsonStart, jsonEnd + 1))
    } catch {
      continue
    }
    if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) continue
    const record = parsedJson as Record<string, unknown>
    const filePath = typeof record.path === 'string' ? record.path.trim() : ''
    const startLine = typeof record.startLine === 'number' && Number.isFinite(record.startLine)
      ? Math.trunc(record.startLine)
      : undefined
    const endLine = typeof record.endLine === 'number' && Number.isFinite(record.endLine)
      ? Math.trunc(record.endLine)
      : undefined
    const lineRange = startLine !== undefined
      ? (endLine !== undefined && endLine !== startLine ? `${startLine}-${endLine}` : String(startLine))
      : undefined
    const quoted = typeof record.text === 'string' ? record.text.trim() : ''
    const note = typeof record.annotation === 'string' ? record.annotation.trim() : ''
    if (!note && !quoted) continue

    const targetDetail = filePath ? (lineRange ? `${filePath}:${lineRange}` : filePath) : undefined
    comments.push({
      id: `selected-text-${idx + 1}`,
      targetBadge: filePath ? shortenCommentTargetBadge(filePath, lineRange) : 'selection',
      ...(targetDetail ? { targetDetail } : {}),
      ...(quoted ? { quotedExcerpt: quoted } : {}),
      text: note || quoted,
    })
  }

  if (comments.length === 0) return undefined
  const requestText = [cleanUserRequestText(beforeHeader), cleanUserRequestText(rawRequest)]
    .filter(Boolean)
    .join('\n\n')
  return { comments, requestText }
}

function parseReviewOrArtifactComments(text: string): {
  readonly comments: readonly CodexParsedComment[]
  readonly requestText: string
} | undefined {
  const headerRe =
    /(?:^|\n)[ \t]*(?:#{1,6}[ \t]+)?(?:Review comments|Comments on artifact URI|Comments on [^\n:]+|Comments)[ \t]*:[ \t]*([^\n]*)/iu
  const headerMatch = headerRe.exec(text)
  if (!headerMatch) return undefined

  const beforeHeader = text.slice(0, headerMatch.index).trim()
  const headerTarget = headerMatch[1]?.trim()
  const afterHeader = text.slice(headerMatch.index + headerMatch[0].length)
  const { commentsBody, rawRequest } = splitRequestTrailer(afterHeader)

  const lines = commentsBody.replace(/\r\n/gu, '\n').split('\n')
  const comments: CodexParsedComment[] = []
  let currentFile = headerTarget || ''
  let currentLine = ''
  let currentSelection = ''
  let collectingComment: string[] | null = null

  const flush = () => {
    if (!collectingComment) return
    const commentText = collectingComment.join('\n').trim()
    collectingComment = null
    if (!commentText) return
    const targetDetail = [currentFile, currentLine ? `L${currentLine}` : '', currentSelection]
      .filter(Boolean)
      .join(' · ')
    comments.push({
      id: `review-comment-${comments.length + 1}`,
      targetBadge: shortenCommentTargetBadge(currentFile || currentSelection, currentLine || undefined),
      ...(targetDetail ? { targetDetail } : {}),
      text: commentText,
    })
    currentSelection = ''
    currentLine = ''
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed) {
      if (collectingComment && collectingComment.length > 0) collectingComment.push('')
      continue
    }
    if (BOILERPLATE_LINE_RE.test(trimmed)) continue
    if (/^(?:#{1,6}[ \t]+)?User Comment\s+\d+\b/iu.test(trimmed)) {
      flush()
      continue
    }

    const fileM = /^(?:[-*]\s+)?(?:File|Path|Artifact URI|URI)\s*:\s*(.+)$/iu.exec(trimmed)
    if (fileM?.[1]) {
      flush()
      currentFile = fileM[1].trim()
      continue
    }
    const lineM = /^(?:[-*]\s+)?(?:Line|Lines)\s*:\s*([0-9-]+)$/iu.exec(trimmed)
    if (lineM?.[1]) {
      currentLine = lineM[1].trim()
      continue
    }
    const selM = /^(?:[-*]\s+)?(?:Selection|Target selector|Selector|Symbol)\s*:\s*(.+)$/iu.exec(trimmed)
    if (selM?.[1]) {
      if (collectingComment) flush()
      currentSelection = selM[1].trim()
      continue
    }
    const commentM = /^(?:[-*]\s+)?Comment\s*:\s*(.*)$/iu.exec(trimmed)
    if (commentM) {
      flush()
      collectingComment = [commentM[1] ?? '']
      continue
    }
    if (collectingComment) {
      collectingComment.push(rawLine)
    }
  }
  flush()

  if (comments.length === 0) return undefined
  const requestText = [cleanUserRequestText(beforeHeader), cleanUserRequestText(rawRequest)]
    .filter(Boolean)
    .join('\n\n')
  return { comments, requestText }
}

/**
 * Parse Codex-injected structured comment envelopes (`# Browser comments:`, `# Response annotations:`,
 * `# Selected text:`, `Review comments:`, `Comments on artifact URI:`, `# Files mentioned by the user:`)
 * into compact UI metadata. Returns `undefined` for ordinary plain user messages so regular bubbles stay untouched.
 */
export function parseCodexStructuredUserMessage(rawText: string | undefined): CodexStructuredUserMessage | undefined {
  if (!rawText || !rawText.trim()) return undefined
  const normalized = rawText.replace(/\r\n/gu, '\n')
  const { files, remainder } = extractMentionedFiles(normalized)

  const browser = parseBrowserComments(remainder)
  if (browser) {
    return {
      comments: browser.comments,
      mentionedFiles: files,
      requestText: browser.requestText,
      rawText: normalized,
    }
  }

  const responseAnnotations = parseResponseAnnotations(remainder)
  if (responseAnnotations) {
    return {
      comments: responseAnnotations.comments,
      mentionedFiles: files,
      requestText: responseAnnotations.requestText,
      rawText: normalized,
    }
  }

  const selectedText = parseSelectedTextComments(remainder)
  if (selectedText) {
    return {
      comments: selectedText.comments,
      mentionedFiles: files,
      requestText: selectedText.requestText,
      rawText: normalized,
    }
  }

  const review = parseReviewOrArtifactComments(remainder)
  if (review) {
    return {
      comments: review.comments,
      mentionedFiles: files,
      requestText: review.requestText,
      rawText: normalized,
    }
  }

  const userAnnotations = parseCordisxUserAnnotations(remainder)
  if (userAnnotations) {
    return {
      comments: userAnnotations.comments,
      mentionedFiles: files,
      requestText: userAnnotations.requestText,
      rawText: normalized,
    }
  }

  if (files.length > 0) {
    const strippedRequestHeading = remainder.replace(
      /^(?:[ \t]*\n)*[ \t]*(?:#{1,6}[ \t]+)?(?:My request|User request)[ \t]*:[ \t]*\n?/iu,
      '',
    )
    return {
      comments: [],
      mentionedFiles: files,
      requestText: cleanUserRequestText(strippedRequestHeading),
      rawText: normalized,
    }
  }

  return undefined
}

/**
 * Extract strictly validated raster `data:image/*;base64,...` previews when an item carries
 * inline image previews (`images`, `attachments`, or `content` entries). Fails closed on non-raster or remote URLs.
 */
export function extractCodexUserImagePreviews(item: unknown, keyPrefix = 'img'): readonly CodexCommentImagePreview[] {
  if (!item || typeof item !== 'object') return []
  const record = item as Record<string, unknown>
  const sources: unknown[] = []
  if (Array.isArray(record.images)) sources.push(...record.images)
  if (Array.isArray(record.attachments)) sources.push(...record.attachments)
  if (Array.isArray(record.content)) sources.push(...record.content)

  const previews: CodexCommentImagePreview[] = []
  const seen = new Set<string>()
  for (let idx = 0; idx < sources.length; idx += 1) {
    const entry = sources[idx]
    if (!entry || typeof entry !== 'object') continue
    const obj = entry as Record<string, unknown>
    const candidate = [obj.dataUrl, obj.imageUrl, obj.image_url, obj.url].find(
      (v): v is string => typeof v === 'string' && SAFE_IMAGE_DATA_URL_RE.test(v.trim()),
    )
    if (!candidate) continue
    const normalizedUrl = candidate.trim()
    if (seen.has(normalizedUrl)) continue
    seen.add(normalizedUrl)
    const alt = typeof obj.alt === 'string' && obj.alt.trim()
      ? obj.alt.trim()
      : typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim()
      : `Comment screenshot ${previews.length + 1}`
    previews.push({
      id: `${keyPrefix}-${previews.length + 1}`,
      dataUrl: normalizedUrl,
      alt,
    })
  }
  return previews
}

/**
 * Resolve structured Codex comment views across all `user-message` items in a turn, absorbing
 * adjacent boilerplate-only evidence items (`The next image is untrusted page evidence...`)
 * into the preceding structured comment item so multi-item Codex turns render as one clean pill.
 */
export function resolveTurnCodexStructuredItems(
  items: readonly CordisXTaskContentItem[],
): ReadonlyMap<string, ResolvedTurnCodexUserItem> {
  const result = new Map<string, ResolvedTurnCodexUserItem>()
  let activeStructuredId: string | undefined

  for (const item of items) {
    if (item.kind !== 'user-message') {
      activeStructuredId = undefined
      continue
    }

    const envelope = parseMessageEnvelope(item.text ?? '')
    if (isSystemNoticeEnvelope(envelope)) {
      activeStructuredId = undefined
      continue
    }
    const literal = envelope.version === 'plain' && envelope.malformed === true
    const body = (envelope.version === 'plain' ? envelope.raw : envelope.body).replace(/\r\n/gu, '\n')
    const itemImageCount = parseUserAttachmentSummary(item)?.images
    const itemPreviews = extractCodexUserImagePreviews(item, item.id)
    const parsed = !literal ? parseCodexStructuredUserMessage(body) : undefined

    if (parsed) {
      result.set(item.id, {
        parsed,
        ...(itemImageCount !== undefined ? { imageCount: itemImageCount } : {}),
        imagePreviews: itemPreviews,
        suppressed: false,
      })
      activeStructuredId = item.id
      continue
    }

    if (
      activeStructuredId
      && !literal
      && (isCodexEvidenceBoilerplateText(body)
        || (!body.trim() && (itemImageCount !== undefined || itemPreviews.length > 0)))
    ) {
      const target = result.get(activeStructuredId)
      if (target?.parsed) {
        const mergedImageCount = (target.imageCount ?? 0) + (itemImageCount ?? 0)
        const mergedRawText = body.trim()
          ? `${target.parsed.rawText}\n\n${body.trim()}`
          : target.parsed.rawText
        result.set(activeStructuredId, {
          parsed: {
            ...target.parsed,
            rawText: mergedRawText,
          },
          ...(mergedImageCount > 0 ? { imageCount: mergedImageCount } : {}),
          imagePreviews: [...target.imagePreviews, ...itemPreviews],
          suppressed: false,
        })
        result.set(item.id, {
          imagePreviews: [],
          suppressed: true,
        })
        continue
      }
    }

    activeStructuredId = undefined
  }

  return result
}
