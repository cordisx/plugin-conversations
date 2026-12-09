import type { CordisXTaskContentItem } from 'cordisx/contracts'
import type { ResolvedActivityProjection } from './history-activity.js'

export type ParsedToolActivityDisplay = {
  readonly hasDetails: boolean
  readonly summaryPreview?: string
  readonly commandLine?: string
  readonly workdir?: string
  readonly argsText?: string
  readonly argsIsJson: boolean
  readonly outputText?: string
}

const LEADING_OUTPUT_RE = /^(?:output|stdout|result|response)\s*:\s*\n?/iu
const INLINE_OUTPUT_RE = /\n\n(?:output|stdout|result|response)\s*:\s*\n?/iu
const FALLBACK_OUTPUT_RE = /\n(?:output|stdout|result|response)\s*:\s*\n?/iu

const COMMAND_KEYS = ['cmd', 'command', 'CommandLine', 'script'] as const
const WORKDIR_KEYS = ['workdir', 'cwd', 'Cwd', 'working_directory'] as const
const PREVIEW_PRIORITY_KEYS = [
  'cmd',
  'command',
  'CommandLine',
  'script',
  'code',
  'path',
  'file_path',
  'Path',
  'AbsolutePath',
  'TargetFile',
  'SearchPath',
  'file',
  'filename',
  'query',
  'Query',
  'url',
  'Url',
  'target',
  'title',
  'focus',
  'message',
  'threadId',
] as const

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function truncateLine(text: string, max: number): string {
  const single = text.replace(/\s+/gu, ' ').trim()
  if (single.length <= max) return single
  return `${single.slice(0, max - 1)}…`
}

function firstMeaningfulLine(text: string | undefined, max = 88): string | undefined {
  if (!text) return undefined
  const lines = text.split(/\r?\n/u).map(line => line.trim()).filter(Boolean)
  if (lines.length === 0) return undefined
  // For Codex JS exec scripts that start with a `// @exec: {...}` directive, prefer the first statement line.
  const first = lines.length > 1 && lines[0]!.startsWith('// @exec:') ? lines[1]! : lines[0]!
  return truncateLine(first, max)
}

function stringifyStructured(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') {
    const trimmed = value.trimEnd()
    return trimmed.trim().length > 0 ? trimmed : undefined
  }
  if (typeof value === 'object') {
    if (!Array.isArray(value) && Object.keys(value).length === 0) return undefined
    if (Array.isArray(value) && value.length === 0) return undefined
    try {
      return JSON.stringify(value, null, 2)
    } catch {
      return undefined
    }
  }
  const str = String(value).trim()
  return str.length > 0 ? str : undefined
}

function isRedundantStatusText(raw: string, toolName: string | undefined): boolean {
  if (!toolName) return false
  if (raw === toolName) return true
  const escaped = toolName.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  return new RegExp(`^${escaped}\\s*·\\s*(?:inProgress|in-progress|completed|failed|declined|unknown)$`, 'u').test(raw)
}

function parseJsonObjectOrArray(raw: string): unknown {
  const trimmed = raw.trim()
  if (
    !(trimmed.startsWith('{') && trimmed.endsWith('}'))
    && !(trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    return undefined
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown
    return parsed !== null && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

function pickKeyPreview(obj: Record<string, unknown>, max: number): string | undefined {
  for (const key of PREVIEW_PRIORITY_KEYS) {
    const value = obj[key]
    if (typeof value === 'string' && value.trim()) {
      return firstMeaningfulLine(value, max)
    }
    if (Array.isArray(value) && value.length > 0 && value.every(entry => typeof entry === 'string')) {
      return truncateLine(value.join(' '), max)
    }
  }
  const pairs: string[] = []
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue
    if (typeof value === 'string') {
      const compact = truncateLine(value, 36)
      if (compact) pairs.push(`${key}=${compact}`)
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      pairs.push(`${key}=${String(value)}`)
    } else if (Array.isArray(value)) {
      pairs.push(`${key}=[${value.length}]`)
    }
    if (pairs.length >= 2) break
  }
  if (pairs.length > 0) return truncateLine(pairs.join(' · '), max)
  try {
    return truncateLine(JSON.stringify(obj), max)
  } catch {
    return undefined
  }
}

function splitToolText(
  raw: string,
  toolName: string | undefined,
): { readonly argsRaw?: string; readonly outputText?: string } {
  const normalized = raw.replace(/\r\n/gu, '\n').trim()
  if (!normalized || isRedundantStatusText(normalized, toolName)) {
    return {}
  }

  const leadingOutput = LEADING_OUTPUT_RE.exec(normalized)
  if (leadingOutput) {
    const after = normalized.slice(leadingOutput[0].length).trimEnd()
    return after.trim() ? { outputText: after } : {}
  }

  const marker = INLINE_OUTPUT_RE.exec(normalized) ?? FALLBACK_OUTPUT_RE.exec(normalized)
  if (marker && marker.index > 0) {
    const before = normalized.slice(0, marker.index).trimEnd()
    const after = normalized.slice(marker.index + marker[0].length).trimEnd()
    return {
      ...(before.trim() && !isRedundantStatusText(before.trim(), toolName) ? { argsRaw: before } : {}),
      ...(after.trim() ? { outputText: after } : {}),
    }
  }

  return { argsRaw: normalized }
}

/**
 * Parse unredacted tool call arguments and outputs for crisp collapsed single-line previews
 * and clearly separated expanded Parameters / Output sections.
 */
export function parseToolActivityDisplay(
  item: CordisXTaskContentItem,
  projection: ResolvedActivityProjection,
  previewMax = 88,
): ParsedToolActivityDisplay {
  const directArgs = Reflect.get(item, 'arguments') ?? Reflect.get(item, 'input')
  const directOutput = Reflect.get(item, 'output') ?? Reflect.get(item, 'result')

  const fromText = splitToolText(item.text ?? '', projection.name)
  const argsRaw = stringifyStructured(directArgs) ?? fromText.argsRaw
  const outputText = stringifyStructured(directOutput) ?? fromText.outputText

  if (!argsRaw && !outputText) {
    return { hasDetails: false, argsIsJson: false }
  }

  let commandLine: string | undefined
  let workdir: string | undefined
  let argsText: string | undefined
  let argsIsJson = false
  let summaryPreview: string | undefined

  if (argsRaw) {
    const parsed = parseJsonObjectOrArray(argsRaw)
    const obj = asRecord(parsed)
    if (obj) {
      argsIsJson = true
      let commandKey: string | undefined
      for (const key of COMMAND_KEYS) {
        const val = obj[key]
        if (typeof val === 'string' && val.trim()) {
          commandLine = val.trimEnd()
          commandKey = key
          break
        }
        if (Array.isArray(val) && val.length > 0 && val.every(entry => typeof entry === 'string')) {
          commandLine = val.join(' ')
          commandKey = key
          break
        }
      }
      let workdirKey: string | undefined
      for (const key of WORKDIR_KEYS) {
        const val = obj[key]
        if (typeof val === 'string' && val.trim()) {
          workdir = val.trim()
          workdirKey = key
          break
        }
      }
      const otherKeys = Object.keys(obj).filter(key => key !== commandKey && key !== workdirKey)
      summaryPreview = commandLine
        ? firstMeaningfulLine(commandLine, previewMax)
        : pickKeyPreview(obj, previewMax)
      // When the object is purely `{ cmd/command, workdir/cwd? }`, display the clean unredacted command + workdir badge;
      // when any extra parameters exist, show the full pretty-printed JSON so zero parameters are hidden.
      if (commandLine && otherKeys.length === 0) {
        argsText = commandLine
        argsIsJson = false
      } else {
        argsText = JSON.stringify(obj, null, 2)
      }
    } else if (Array.isArray(parsed)) {
      argsIsJson = true
      argsText = JSON.stringify(parsed, null, 2)
      summaryPreview = truncateLine(JSON.stringify(parsed), previewMax)
    } else {
      argsText = argsRaw
      summaryPreview = firstMeaningfulLine(argsRaw, previewMax)
    }
  } else if (outputText) {
    summaryPreview = firstMeaningfulLine(outputText, previewMax)
  }

  return {
    hasDetails: Boolean(argsText || commandLine || outputText),
    ...(summaryPreview ? { summaryPreview } : {}),
    ...(commandLine ? { commandLine } : {}),
    ...(workdir ? { workdir } : {}),
    ...(argsText ? { argsText } : {}),
    argsIsJson,
    ...(outputText ? { outputText } : {}),
  }
}
