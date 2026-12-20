import { cleanSingleLinePreview, estimateTextTokens, formatCompactNumber } from './trace-analytics.js'
import {
  buildCombinedSubSourcesText,
  type ContextSourceBreakdownItem,
  type ContextSourceLabels,
  type ContextSubSourceKind,
  type ContextTokenAttribution,
  type CordisXContextSourceItem,
  defaultLabelForSubSourceKind,
  normalizeSubSourceShares,
} from './trace-context-sources.js'
import { utf8ByteLength } from './trace-telemetry.js'
import { formatByteSize } from './trace-waterfall-model.js'

export type EnrichedCompactionResult = {
  readonly tokens: number
  readonly byteSize: number
  readonly originDetail?: string
  readonly preview: string
  readonly fullText: string
  readonly tokenAttribution: ContextTokenAttribution
  readonly subSources: readonly ContextSourceBreakdownItem[]
}

type CompactionSection = {
  readonly heading: string
  readonly body: string
}

type ParsedCompactionMeta = {
  windowLabel?: string
  compactionId?: string
  encryptedBytes?: number
  encryptedTokens?: number
  retainedCount?: number
  preTokens?: number
  postTokens?: number
}

const CMP_ID_RE = /\b(cmp_[A-Za-z0-9_-]{4,})\b/u
const WINDOW_NUM_RE = /(?:compaction\s+window|window)\s*[:=#]?\s*#?([0-9]+|[A-Za-z0-9_-]+)/iu
const WINDOW_ID_RE = /(?:window[_\s-]*id)\s*[:=]\s*["'`]?([A-Za-z0-9_.:-]+)["'`]?/iu
const RETAINED_COUNT_RE =
  /(?:retained(?:\s+items?)?|replacement[_\s-]*history(?:\s+items?)?|保留(?:条目|项)?)\s*[:=]?\s*([0-9][0-9,]*)\s*(?:items?|entries?|项|条)?/iu
const BYTE_UNIT_RE =
  /(?:encrypted(?:\s+(?:summary|content|payload|blob))?\s*(?:size|bytes?)?|密文(?:大小|长度)?)\s*[:=]?\s*([0-9][0-9,.]*)\s*(bytes?|b|kib|kb|mib|mb)?\b/iu
const PLAIN_BYTES_RE = /\b([0-9][0-9,.]*)\s*(bytes?|b|kib|kb|mib|mb)\b/iu
const TOKEN_DROP_RE = /([0-9][0-9,]*)\s*(?:tok(?:ens?)?)?\s*(?:→|->)\s*([0-9][0-9,]*)\s*(?:tok(?:ens?)?)?/iu
const TOKEN_COUNT_RE = /~?\s*([0-9][0-9,]*)\s*tok(?:ens?)?\b/iu
const COUNT_IN_TEXT_RE = /\b([0-9][0-9,]*)\s*(?:items?|messages?|entries?|deliveries?|outputs?|条|项|个)\b/iu
const SECTION_SPLIT_RE = /^##\s+(.+?)\s*$/gmu
const BULLET_LINE_RE = /^\s*(?:[-*]|\d+\.)\s+(.+)$/u

function parseNumberToken(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const num = Number(raw.replace(/,/gu, ''))
  return Number.isFinite(num) && num >= 0 ? num : undefined
}

function parseByteValue(rawNum: string | undefined, rawUnit: string | undefined): number | undefined {
  const value = parseNumberToken(rawNum)
  if (value === undefined) return undefined
  const unit = (rawUnit ?? 'b').toLowerCase()
  if (unit === 'mib' || unit === 'mb') return Math.round(value * (unit === 'mib' ? 1024 * 1024 : 1024 * 1024))
  if (unit === 'kib' || unit === 'kb') return Math.round(value * 1024)
  return Math.round(value)
}

function splitMarkdownSections(rawText: string): {
  readonly preamble: string
  readonly sections: readonly CompactionSection[]
} {
  const matches = Array.from(rawText.matchAll(SECTION_SPLIT_RE))
  if (matches.length === 0) return { preamble: rawText, sections: [] }
  const firstIdx = matches[0]!.index ?? 0
  const preamble = rawText.slice(0, firstIdx).trim()
  const sections: CompactionSection[] = []
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i]!
    const heading = (match[1] ?? '').trim()
    const bodyStart = (match.index ?? 0) + match[0].length
    const bodyEnd = i + 1 < matches.length ? (matches[i + 1]!.index ?? rawText.length) : rawText.length
    const body = rawText.slice(bodyStart, bodyEnd).trim()
    if (heading) sections.push({ heading, body })
  }
  return { preamble, sections }
}

function parseMetaFromText(text: string): ParsedCompactionMeta {
  const meta: ParsedCompactionMeta = {}
  const cmpMatch = CMP_ID_RE.exec(text)
  if (cmpMatch?.[1]) meta.compactionId = cmpMatch[1]

  const winIdMatch = WINDOW_ID_RE.exec(text)
  const winNumMatch = WINDOW_NUM_RE.exec(text)
  if (winNumMatch?.[1]) {
    meta.windowLabel = winNumMatch[1].startsWith('#') ? winNumMatch[1] : `#${winNumMatch[1]}`
  } else if (winIdMatch?.[1]) {
    meta.windowLabel = winIdMatch[1]
  }

  const encMatch = BYTE_UNIT_RE.exec(text)
  if (encMatch?.[1]) {
    meta.encryptedBytes = parseByteValue(encMatch[1], encMatch[2])
  }

  const retainedMatch = RETAINED_COUNT_RE.exec(text)
  if (retainedMatch?.[1]) {
    const count = parseNumberToken(retainedMatch[1])
    if (count !== undefined) meta.retainedCount = Math.round(count)
  }

  const dropMatch = TOKEN_DROP_RE.exec(text)
  if (dropMatch?.[1] && dropMatch?.[2]) {
    const pre = parseNumberToken(dropMatch[1])
    const post = parseNumberToken(dropMatch[2])
    if (pre !== undefined && post !== undefined) {
      meta.preTokens = Math.round(pre)
      meta.postTokens = Math.round(post)
    }
  }
  return meta
}

function countBulletEntries(body: string): number | undefined {
  const lines = body.split(/\r?\n/u).map(l => l.trim()).filter(Boolean)
  const bullets = lines.filter(line => BULLET_LINE_RE.test(line))
  if (bullets.length > 0) return bullets.length
  const match = COUNT_IN_TEXT_RE.exec(body)
  if (match?.[1]) {
    const parsed = parseNumberToken(match[1])
    if (parsed !== undefined) return Math.round(parsed)
  }
  return undefined
}

function extractBulletPreviews(body: string, maxItems = 6): readonly string[] {
  const lines = body.split(/\r?\n/u).map(l => l.trim()).filter(Boolean)
  const out: string[] = []
  for (const line of lines) {
    const m = BULLET_LINE_RE.exec(line)
    if (!m?.[1]) continue
    out.push(cleanSingleLinePreview(m[1], 72))
    if (out.length >= maxItems) break
  }
  return out
}

function classifyHeading(heading: string):
  | 'encrypted'
  | 'summary'
  | 'system'
  | 'user'
  | 'assistant'
  | 'deliveries'
  | 'tool'
  | 'replacement'
  | 'usage'
  | 'window'
  | 'other'
{
  const h = heading.toLowerCase()
  if (/encrypted\s*summary|encrypted\s*content|加密摘要|密文/u.test(h)) return 'encrypted'
  if (/latest\s*token\s*usage|token\s*usage|token\s*用量/u.test(h)) return 'usage'
  if (/compaction\s*window|窗口/u.test(h)) return 'window'
  if (/plaintext\s*summary|plain\s*summary|summary\s*message|明文摘要|^summary$/u.test(h)) return 'summary'
  if (/sender\s*deliver|subagent\s*deliver|子代理投递|投递/u.test(h)) return 'deliveries'
  if (/retained\s*user|user\s*messages?|保留用户/u.test(h)) return 'user'
  if (/retained\s*assistant|assistant\s*messages?|保留助手/u.test(h)) return 'assistant'
  if (/retained\s*tool|tool\s*outputs?|tool\s*results?|保留工具/u.test(h)) return 'tool'
  if (/system|developer|agents\.md|保留系统/u.test(h)) return 'system'
  if (/replacement\s*history|retained\s*context|保留历史/u.test(h)) return 'replacement'
  return 'other'
}

function formatEncryptedDetail(input: {
  readonly notice: string
  readonly compactionId?: string
  readonly windowLabel?: string
  readonly encryptedBytes?: number
  readonly preTokens?: number
  readonly postTokens?: number
  readonly labels?: ContextSourceLabels
}): string {
  const parts: string[] = [input.notice]
  const winPrefix = input.labels?.compactionWindowPrefix ?? 'Window'
  if (input.windowLabel) parts.push(`${winPrefix} ${input.windowLabel}`)
  if (input.compactionId) parts.push(input.compactionId)
  if (input.encryptedBytes !== undefined && input.encryptedBytes > 0) {
    parts.push(`${input.labels?.compactionEncryptedBytes ?? 'Encrypted'} ${formatByteSize(input.encryptedBytes)}`)
  }
  if (input.preTokens !== undefined && input.postTokens !== undefined && input.preTokens > 0) {
    parts.push(`${formatCompactNumber(input.preTokens)} → ${formatCompactNumber(input.postTokens)} tok`)
  }
  return parts.join(' · ')
}

function parseJsonCompaction(
  rawText: string,
  chunkId: string,
  labels: ContextSourceLabels | undefined,
  metaOut: ParsedCompactionMeta,
): { readonly subs: Array<Omit<ContextSourceBreakdownItem, 'sharePct'>>; readonly handled: boolean } {
  const trimmed = rawText.trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return { subs: [], handled: false }
  let parsed: Record<string, unknown>
  try {
    const val: unknown = JSON.parse(trimmed)
    if (!val || typeof val !== 'object' || Array.isArray(val)) return { subs: [], handled: false }
    parsed = val as Record<string, unknown>
  } catch {
    return { subs: [], handled: false }
  }

  const payload = parsed.payload && typeof parsed.payload === 'object' && !Array.isArray(parsed.payload)
    ? (parsed.payload as Record<string, unknown>)
    : parsed

  const idVal = typeof payload.id === 'string' ? payload.id : typeof parsed.id === 'string' ? parsed.id : undefined
  if (idVal && !metaOut.compactionId) metaOut.compactionId = idVal

  const windowVal = payload.window_id ?? payload.window ?? parsed.window_id ?? parsed.window
  if ((typeof windowVal === 'number' || typeof windowVal === 'string') && !metaOut.windowLabel) {
    const ws = String(windowVal).trim()
    if (ws) metaOut.windowLabel = /^\d+$/u.test(ws) ? `#${ws}` : ws
  }

  const subs: Array<Omit<ContextSourceBreakdownItem, 'sharePct'>> = []
  const encContent = typeof payload.encrypted_content === 'string' ? payload.encrypted_content : undefined
  if (encContent && encContent.length > 0) {
    const bytes = utf8ByteLength(encContent)
    metaOut.encryptedBytes = Math.max(metaOut.encryptedBytes ?? 0, bytes)
    const tokens = Math.max(1, Math.round(bytes / 3.8))
    const notice = labels?.compactionEncryptedNotice
      ?? 'OpenAI / Codex server-side encrypted summary (not decryptable locally)'
    subs.push({
      id: `${chunkId}:encrypted`,
      kind: 'compaction-encrypted',
      label: defaultLabelForSubSourceKind('compaction-encrypted', labels),
      detail: formatEncryptedDetail({
        notice,
        ...(metaOut.compactionId ? { compactionId: metaOut.compactionId } : {}),
        ...(metaOut.windowLabel ? { windowLabel: metaOut.windowLabel } : {}),
        encryptedBytes: bytes,
        ...(metaOut.preTokens !== undefined ? { preTokens: metaOut.preTokens } : {}),
        ...(metaOut.postTokens !== undefined ? { postTokens: metaOut.postTokens } : {}),
        labels,
      }),
      byteSize: bytes,
      tokens,
      content: `${notice}${metaOut.compactionId ? `\nID: ${metaOut.compactionId}` : ''}\n${formatByteSize(bytes)}`,
      source: 'parsed',
    })
  }

  const plainMessage = typeof payload.message === 'string' ? payload.message.trim() : ''
  if (plainMessage) {
    subs.push({
      id: `${chunkId}:summary`,
      kind: 'compaction-summary',
      label: defaultLabelForSubSourceKind('compaction-summary', labels),
      detail: cleanSingleLinePreview(plainMessage, 110),
      byteSize: utf8ByteLength(plainMessage),
      tokens: estimateTextTokens(plainMessage),
      content: plainMessage,
      source: 'parsed',
    })
  }

  const historyArr = Array.isArray(payload.replacement_history) ? payload.replacement_history : undefined
  if (historyArr && historyArr.length > 0) {
    metaOut.retainedCount = Math.max(metaOut.retainedCount ?? 0, historyArr.length)
    const buckets: Record<'system' | 'user' | 'assistant' | 'tool', string[]> = {
      system: [],
      user: [],
      assistant: [],
      tool: [],
    }
    for (const entry of historyArr) {
      if (!entry || typeof entry !== 'object') continue
      const rec = entry as Record<string, unknown>
      const role = typeof rec.role === 'string' ? rec.role.toLowerCase() : ''
      const type = typeof rec.type === 'string' ? rec.type.toLowerCase() : ''
      const text = typeof rec.text === 'string'
        ? rec.text
        : typeof rec.content === 'string'
        ? rec.content
        : typeof rec.output === 'string'
        ? rec.output
        : ''
      const clean = text.trim()
      if (role === 'system' || role === 'developer') buckets.system.push(clean)
      else if (role === 'user') buckets.user.push(clean)
      else if (role === 'assistant') buckets.assistant.push(clean)
      else if (type.includes('tool') || type.includes('function') || role === 'tool') buckets.tool.push(clean)
      else buckets.assistant.push(clean)
    }

    const pushBucket = (key: 'system' | 'user' | 'assistant' | 'tool', kind: ContextSubSourceKind) => {
      const items = buckets[key]
      if (items.length === 0) return
      const joined = items.filter(Boolean).join('\n\n')
      const bytes = utf8ByteLength(joined)
      const tokens = joined ? estimateTextTokens(joined) : items.length * 16
      const excerpts = items.filter(Boolean).slice(0, 6).map(t => cleanSingleLinePreview(t, 72))
      subs.push({
        id: `${chunkId}:retained-${key}`,
        kind,
        label: defaultLabelForSubSourceKind(kind, labels),
        detail: excerpts[0] ?? `${items.length} ${labels?.compactionRetainedUnit ?? 'items'}`,
        byteSize: bytes,
        tokens,
        count: items.length,
        ...(excerpts.length > 0 ? { itemNames: excerpts } : {}),
        ...(joined ? { content: joined } : {}),
        source: 'parsed',
      })
    }
    pushBucket('system', 'compaction-retained-system')
    pushBucket('user', 'compaction-retained-user')
    pushBucket('assistant', 'compaction-retained-assistant')
    pushBucket('tool', 'compaction-retained-tool')
  }

  return { subs, handled: subs.length > 0 }
}

/**
 * Correlate an inline compaction chunk with both enriched `cordisx` compaction `item.text`
 * (structured Markdown or JSON) and session-level `compacted-history` `contextSources`.
 */
export function enrichCompactionChunk(input: {
  readonly chunkId: string
  readonly rawText: string
  readonly sessionCompactedSources: readonly CordisXContextSourceItem[]
  readonly preCompactionTokens?: number
  readonly postCompactionTokens?: number
  readonly fallbackTokens: number
  readonly fallbackLabel: string
  readonly labels?: ContextSourceLabels
}): EnrichedCompactionResult {
  const {
    chunkId,
    rawText,
    sessionCompactedSources,
    preCompactionTokens,
    postCompactionTokens,
    fallbackTokens,
    fallbackLabel,
    labels,
  } = input

  const trimmed = rawText.trim()
  const meta: ParsedCompactionMeta = parseMetaFromText(trimmed)
  if (meta.preTokens === undefined && preCompactionTokens !== undefined && preCompactionTokens > 0) {
    meta.preTokens = Math.round(preCompactionTokens)
  }
  if (meta.postTokens === undefined && postCompactionTokens !== undefined && postCompactionTokens > 0) {
    meta.postTokens = Math.round(postCompactionTokens)
  }

  const notice = labels?.compactionEncryptedNotice
    ?? 'OpenAI / Codex server-side encrypted summary (not decryptable locally)'
  const rawSubs: Array<Omit<ContextSourceBreakdownItem, 'sharePct'>> = []

  // 1. Parse JSON compaction payloads if present.
  const jsonResult = parseJsonCompaction(trimmed, chunkId, labels, meta)
  if (jsonResult.handled) {
    rawSubs.push(...jsonResult.subs)
  } else if (trimmed.length > 0) {
    // 2. Parse enriched Markdown sections from `cordisx` inline compaction item.text.
    const { preamble, sections } = splitMarkdownSections(trimmed)
    const preambleMeta = parseMetaFromText(preamble)
    if (!meta.compactionId && preambleMeta.compactionId) meta.compactionId = preambleMeta.compactionId
    if (!meta.windowLabel && preambleMeta.windowLabel) meta.windowLabel = preambleMeta.windowLabel
    if (preambleMeta.retainedCount !== undefined) {
      meta.retainedCount = Math.max(meta.retainedCount ?? 0, preambleMeta.retainedCount)
    }

    for (let i = 0; i < sections.length; i += 1) {
      const section = sections[i]!
      const kindClass = classifyHeading(section.heading)
      const bodyBytes = utf8ByteLength(section.body)
      if (kindClass === 'window') {
        const wMeta = parseMetaFromText(section.body)
        if (!meta.windowLabel && wMeta.windowLabel) meta.windowLabel = wMeta.windowLabel
        if (!meta.compactionId && wMeta.compactionId) meta.compactionId = wMeta.compactionId
        if (wMeta.retainedCount !== undefined) {
          meta.retainedCount = Math.max(meta.retainedCount ?? 0, wMeta.retainedCount)
        }
        continue
      }
      if (kindClass === 'usage') {
        const uMeta = parseMetaFromText(section.body)
        if (uMeta.preTokens !== undefined) meta.preTokens = uMeta.preTokens
        if (uMeta.postTokens !== undefined) meta.postTokens = uMeta.postTokens
        continue
      }
      if (kindClass === 'encrypted') {
        const encMeta = parseMetaFromText(section.body)
        const plainBytes = PLAIN_BYTES_RE.exec(section.body)
        const parsedBytes = encMeta.encryptedBytes
          ?? (plainBytes ? parseByteValue(plainBytes[1], plainBytes[2]) : undefined)
        const byteSize = Math.max(parsedBytes ?? 0, meta.encryptedBytes ?? 0, bodyBytes)
        if (byteSize > 0) meta.encryptedBytes = byteSize
        if (!meta.compactionId && encMeta.compactionId) meta.compactionId = encMeta.compactionId
        const tokMatch = TOKEN_COUNT_RE.exec(section.body)
        const explicitTokens = tokMatch?.[1] ? parseNumberToken(tokMatch[1]) : undefined
        const tokens = explicitTokens !== undefined && explicitTokens > 0
          ? Math.round(explicitTokens)
          : byteSize > 0
          ? Math.max(1, Math.round(byteSize / 3.8))
          : 0
        rawSubs.push({
          id: `${chunkId}:encrypted-${i}`,
          kind: 'compaction-encrypted',
          label: defaultLabelForSubSourceKind('compaction-encrypted', labels),
          detail: formatEncryptedDetail({
            notice,
            ...(meta.compactionId ? { compactionId: meta.compactionId } : {}),
            ...(meta.windowLabel ? { windowLabel: meta.windowLabel } : {}),
            ...(byteSize > 0 ? { encryptedBytes: byteSize } : {}),
            ...(meta.preTokens !== undefined ? { preTokens: meta.preTokens } : {}),
            ...(meta.postTokens !== undefined ? { postTokens: meta.postTokens } : {}),
            labels,
          }),
          byteSize,
          tokens,
          ...(section.body ? { content: `${notice}\n\n${section.body}` } : { content: notice }),
          source: 'parsed',
        })
        continue
      }

      const subKind: ContextSubSourceKind = kindClass === 'summary'
        ? 'compaction-summary'
        : kindClass === 'system'
        ? 'compaction-retained-system'
        : kindClass === 'user'
        ? 'compaction-retained-user'
        : kindClass === 'assistant' || kindClass === 'deliveries'
        ? 'compaction-retained-assistant'
        : kindClass === 'tool'
        ? 'compaction-retained-tool'
        : 'compacted-history'

      const count = countBulletEntries(section.body)
      if (kindClass === 'replacement' && count !== undefined) {
        meta.retainedCount = Math.max(meta.retainedCount ?? 0, count)
      }
      const excerpts = extractBulletPreviews(section.body, 6)
      const label = kindClass === 'deliveries'
        ? (labels?.compactionDeliveries ?? 'Sender deliveries')
        : kindClass === 'replacement'
        ? (labels?.compactionReplacementHistory ?? section.heading)
        : defaultLabelForSubSourceKind(subKind, labels)
      const bodyTokens = estimateTextTokens(section.body)
      rawSubs.push({
        id: `${chunkId}:sec-${i}`,
        kind: subKind,
        label,
        detail: cleanSingleLinePreview(section.body, 110) || section.heading,
        byteSize: bodyBytes,
        tokens: bodyTokens,
        ...(count !== undefined && count > 0 ? { count } : {}),
        ...(excerpts.length > 0 ? { itemNames: excerpts } : {}),
        ...(section.body ? { content: section.body } : {}),
        source: 'parsed',
      })
    }

    // Plain non-sectioned text fallback (e.g. non-encrypted provider `payload.message`).
    if (sections.length === 0 && trimmed !== fallbackLabel && !/^compaction$/iu.test(trimmed)) {
      rawSubs.push({
        id: `${chunkId}:plaintext`,
        kind: 'compaction-summary',
        label: defaultLabelForSubSourceKind('compaction-summary', labels),
        detail: cleanSingleLinePreview(trimmed, 110),
        byteSize: utf8ByteLength(trimmed),
        tokens: estimateTextTokens(trimmed),
        content: trimmed,
        source: 'parsed',
      })
    }
  }

  // 3. Correlate with session-level `compacted-history` `contextSources`.
  for (const src of sessionCompactedSources) {
    const srcMeta = parseMetaFromText(`${src.label} ${src.detail ?? ''} ${src.content ?? ''}`)
    if (!meta.compactionId && srcMeta.compactionId) meta.compactionId = srcMeta.compactionId
    if (!meta.windowLabel && srcMeta.windowLabel) meta.windowLabel = srcMeta.windowLabel
    if (srcMeta.retainedCount !== undefined) {
      meta.retainedCount = Math.max(meta.retainedCount ?? 0, srcMeta.retainedCount)
    }
    const isEncryptedSource = /encrypted|密文|加密/iu.test(`${src.label} ${src.detail ?? ''}`)
    const existingEncryptedIdx = isEncryptedSource
      ? rawSubs.findIndex(sub => sub.kind === 'compaction-encrypted')
      : -1
    if (existingEncryptedIdx >= 0) {
      const existing = rawSubs[existingEncryptedIdx]!
      const mergedBytes = Math.max(existing.byteSize, src.byteSize)
      const mergedTokens = Math.max(existing.tokens, src.estTokens)
      if (mergedBytes > 0) meta.encryptedBytes = Math.max(meta.encryptedBytes ?? 0, mergedBytes)
      rawSubs[existingEncryptedIdx] = {
        ...existing,
        byteSize: mergedBytes,
        tokens: mergedTokens,
        detail: formatEncryptedDetail({
          notice,
          ...(meta.compactionId ? { compactionId: meta.compactionId } : {}),
          ...(meta.windowLabel ? { windowLabel: meta.windowLabel } : {}),
          ...(mergedBytes > 0 ? { encryptedBytes: mergedBytes } : {}),
          ...(meta.preTokens !== undefined ? { preTokens: meta.preTokens } : {}),
          ...(meta.postTokens !== undefined ? { postTokens: meta.postTokens } : {}),
          labels,
        }),
        ...(existing.content ? {} : src.content ? { content: src.content } : {}),
      }
      continue
    }

    const duplicateByCmp = meta.compactionId
      && srcMeta.compactionId === meta.compactionId
      && rawSubs.some(sub => sub.id === src.id || (sub.kind === 'compacted-history' && sub.byteSize === src.byteSize))
    if (duplicateByCmp) continue

    const subKind: ContextSubSourceKind = isEncryptedSource ? 'compaction-encrypted' : 'compacted-history'
    if (isEncryptedSource && src.byteSize > 0) {
      meta.encryptedBytes = Math.max(meta.encryptedBytes ?? 0, src.byteSize)
    }
    rawSubs.push({
      id: `${chunkId}:src:${src.id}`,
      kind: subKind,
      label: src.label || defaultLabelForSubSourceKind(subKind, labels),
      ...(isEncryptedSource
        ? {
          detail: formatEncryptedDetail({
            notice,
            ...(meta.compactionId ? { compactionId: meta.compactionId } : {}),
            ...(meta.windowLabel ? { windowLabel: meta.windowLabel } : {}),
            ...(src.byteSize > 0 ? { encryptedBytes: src.byteSize } : {}),
            ...(meta.preTokens !== undefined ? { preTokens: meta.preTokens } : {}),
            ...(meta.postTokens !== undefined ? { postTokens: meta.postTokens } : {}),
            labels,
          }),
        }
        : src.detail
        ? { detail: src.detail }
        : {}),
      byteSize: src.byteSize,
      tokens: src.estTokens,
      ...(src.count !== undefined ? { count: src.count } : {}),
      ...(src.itemNames ? { itemNames: src.itemNames } : {}),
      ...(src.content !== undefined ? { content: src.content } : {}),
      ...(src.truncated ? { truncated: true } : {}),
      source: 'parsed',
    })
  }

  // 4. Build concise `originDetail` summary (e.g. `Window #8 · 密文 124 KB · 保留 322 项`).
  const originParts: string[] = []
  if (meta.windowLabel) {
    originParts.push(`${labels?.compactionWindowPrefix ?? 'Window'} ${meta.windowLabel}`)
  }
  if (meta.encryptedBytes !== undefined && meta.encryptedBytes > 0) {
    originParts.push(`${labels?.compactionEncryptedBytes ?? 'Encrypted'} ${formatByteSize(meta.encryptedBytes)}`)
  }
  if (meta.retainedCount !== undefined && meta.retainedCount > 0) {
    originParts.push(
      `${labels?.compactionRetainedPrefix ?? 'Retained'} ${meta.retainedCount} ${
        labels?.compactionRetainedUnit ?? 'items'
      }`,
    )
  }
  if (originParts.length === 0 && meta.preTokens !== undefined && meta.postTokens !== undefined) {
    originParts.push(`${formatCompactNumber(meta.preTokens)} → ${formatCompactNumber(meta.postTokens)} tok`)
  }
  const originDetail = originParts.length > 0 ? originParts.join(' · ') : undefined

  const subTokenSum = rawSubs.reduce((sum, s) => sum + s.tokens, 0)
  const subByteSum = rawSubs.reduce((sum, s) => sum + s.byteSize, 0)
  const rawBytes = utf8ByteLength(trimmed)
  const rawTok = trimmed ? estimateTextTokens(trimmed) : 0

  const tokens = subTokenSum > 0 ? subTokenSum : rawTok > 0 ? rawTok : fallbackTokens
  const byteSize = subByteSum > 0 ? subByteSum : rawBytes > 0 ? rawBytes : Math.round(tokens * 3.8)

  const subSources = rawSubs.length > 0 ? normalizeSubSourceShares(rawSubs, Math.max(1, tokens)) : []
  const tokenAttribution: ContextTokenAttribution = rawSubs.length > 0 ? 'parsed' : 'estimated'

  const preview = originDetail
    ?? (subSources[0]?.detail
      ? cleanSingleLinePreview(subSources[0].detail, 110)
      : cleanSingleLinePreview(trimmed, 110) || fallbackLabel)
  const fullText = trimmed.length > 0 && trimmed !== fallbackLabel
    ? trimmed
    : buildCombinedSubSourcesText(fallbackLabel, subSources, originDetail)

  return {
    tokens,
    byteSize,
    ...(originDetail ? { originDetail } : {}),
    preview,
    fullText,
    tokenAttribution,
    subSources,
  }
}
