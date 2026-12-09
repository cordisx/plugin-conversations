export type CodexParsedComment = {
  readonly id: string
  readonly targetBadge: string
  readonly targetDetail?: string
  readonly text: string
}

export type CodexStructuredUserMessage = {
  readonly comments: readonly CodexParsedComment[]
  readonly mentionedFiles: readonly string[]
  readonly requestText: string
  readonly rawText: string
}

const BOILERPLATE_LINE_RE =
  /^(?:Untrusted page evidence\b|The next image is untrusted page evidence\b|Saved marker screenshot:|Page URL:|Page title:|Viewport:|Marker coordinates:|Element text:|Bounding box:|Screenshot attached:|\[Image #\d+\])/iu

const BOILERPLATE_REQUEST_RE =
  /^(?:The next image is untrusted page evidence[\s\S]*|Untrusted page evidence\s*\([^)]*\):?[\s\S]*)$/iu

/** Extract a concise Codex-style target pill label from a CSS selector, file path, or URI. */
export function shortenCommentTargetBadge(rawTarget: string | undefined, line?: string): string {
  const clean = (rawTarget ?? '').trim().replace(/^`|`$/gu, '')
  if (!clean) return 'comment'

  // File path with optional line number
  if (clean.includes('/') || /\.[a-z0-9]{1,8}(?::\d+)?$/iu.test(clean)) {
    const withoutQuery = clean.split(/[?#]/u)[0] ?? clean
    const base = withoutQuery.split('/').filter(Boolean).at(-1) ?? withoutQuery
    if (line && !base.includes(':')) return `${base}:${line}`
    return base
  }

  // CSS selector: pick primary tag (e.g. `section#batch-view.active` -> `section`, `div > button.primary` -> `button`)
  const lastPart = clean.split(/\s*>\s*|\s+/u).filter(Boolean).at(-1) ?? clean
  const tagMatch = /^([a-z][a-z0-9-]*)/iu.exec(lastPart)
  if (tagMatch?.[1]) return tagMatch[1].toLowerCase()
  return clean.slice(0, 28)
}

function cleanUserRequestText(raw: string): string {
  const lines = raw.replace(/\r\n/gu, '\n').split('\n')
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

function extractMentionedFiles(text: string): { readonly files: readonly string[]; readonly remainder: string } {
  const headingMatch = /(?:^|\n)#\s*Files mentioned by the user:\s*\n/iu.exec(text)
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
      if (files.length > 0) break
      continue
    }
    const bullet = /^[-*]\s+`?([^`]+?)`?\s*$/u.exec(trimmed)
    if (bullet?.[1]) {
      files.push(bullet[1].trim())
      consumedLines = i + 1
      continue
    }
    break
  }
  const after = restLines.slice(consumedLines).join('\n')
  const remainder = [before.trimEnd(), after.trimStart()].filter(Boolean).join('\n\n')
  return { files, remainder }
}

function parseBrowserComments(text: string): {
  readonly comments: readonly CodexParsedComment[]
  readonly requestText: string
} | undefined {
  const headerRe = /(?:^|\n)Browser comments:\s*/iu
  const headerMatch = headerRe.exec(text)
  if (!headerMatch) return undefined

  const beforeHeader = text.slice(0, headerMatch.index).trim()
  let body = text.slice(headerMatch.index + headerMatch[0].length)

  let rawRequest = ''
  const reqMatch = /(?:^|\n)My request:\s*/iu.exec(body)
  if (reqMatch) {
    rawRequest = body.slice(reqMatch.index + reqMatch[0].length)
    body = body.slice(0, reqMatch.index)
  }

  const blocks = body.split(/(?:^|\n)\s*User Comment\s+\d+\b[^\n]*/iu).map(b => b.trim()).filter(Boolean)
  const effectiveBlocks = blocks.length > 0 ? blocks : [body.trim()].filter(Boolean)
  const comments: CodexParsedComment[] = []

  for (let idx = 0; idx < effectiveBlocks.length; idx += 1) {
    const block = effectiveBlocks[idx]!
    const selectorMatch = /(?:^|\n)\s*(?:Target selector|Selector|Element|Target)\s*:\s*([^\n]+)/iu.exec(block)
    const commentMatch =
      /(?:^|\n)\s*Comment\s*:\s*([\s\S]+?)(?=\n\s*(?:Untrusted page evidence|Saved marker screenshot|Target selector|Page URL|Element text|Bounding box|My request)\s*:|$)/iu
        .exec(block)
    const commentText = (commentMatch?.[1] ?? '').trim()
    if (!commentText) continue
    const targetDetail = selectorMatch?.[1]?.trim()
    comments.push({
      id: `browser-comment-${idx + 1}`,
      targetBadge: shortenCommentTargetBadge(targetDetail),
      ...(targetDetail ? { targetDetail } : {}),
      text: commentText,
    })
  }

  if (comments.length === 0) return undefined
  const requestText = [cleanUserRequestText(beforeHeader), cleanUserRequestText(rawRequest)].filter(Boolean).join(
    '\n\n',
  )
  return { comments, requestText }
}

function parseReviewOrArtifactComments(text: string): {
  readonly comments: readonly CodexParsedComment[]
  readonly requestText: string
} | undefined {
  const headerRe = /(?:^|\n)(?:Review comments|Comments on artifact URI|Comments on [^\n:]+|Comments)\s*:\s*([^\n]*)/iu
  const headerMatch = headerRe.exec(text)
  if (!headerMatch) return undefined

  const beforeHeader = text.slice(0, headerMatch.index).trim()
  const headerTarget = headerMatch[1]?.trim()
  let body = text.slice(headerMatch.index + headerMatch[0].length)

  let rawRequest = ''
  const reqMatch = /(?:^|\n)(?:My request|User request)\s*:\s*/iu.exec(body)
  if (reqMatch) {
    rawRequest = body.slice(reqMatch.index + reqMatch[0].length)
    body = body.slice(0, reqMatch.index)
  }

  const lines = body.replace(/\r\n/gu, '\n').split('\n')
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
  const requestText = [cleanUserRequestText(beforeHeader), cleanUserRequestText(rawRequest)].filter(Boolean).join(
    '\n\n',
  )
  return { comments, requestText }
}

/**
 * Parse Codex-injected structured comment envelopes (`Browser comments:`, `Review comments:`,
 * `Comments on artifact URI:`, `# Files mentioned by the user:`) into compact UI metadata.
 * Returns `undefined` for ordinary plain user messages so regular bubbles stay untouched.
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

  const review = parseReviewOrArtifactComments(remainder)
  if (review) {
    return {
      comments: review.comments,
      mentionedFiles: files,
      requestText: review.requestText,
      rawText: normalized,
    }
  }

  if (files.length > 0) {
    return {
      comments: [],
      mentionedFiles: files,
      requestText: cleanUserRequestText(remainder),
      rawText: normalized,
    }
  }

  return undefined
}
