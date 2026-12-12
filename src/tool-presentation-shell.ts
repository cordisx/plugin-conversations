const CHANNEL_SUBCOMMANDS = new Set(['send', 'send-many', 'ask', 'reaction'] as const)
export type ChannelCliAction = 'send' | 'send-many' | 'ask' | 'reaction'

const EXECUTABLE_WRAPPERS = new Set([
  'env',
  'node',
  'bun',
  'deno',
  'tsx',
  'npx',
  'timeout',
  'command',
  'exec',
])

const SENSITIVE_FLAG_NAMES = new Set([
  '--context',
  '--progress-token',
  '--token',
  '--secret',
  '--app-secret',
  '--api-key',
  '--cookie',
])

type ShellSegment = {
  readonly tokens: readonly string[]
  readonly separatorBefore?: string
}

export type ParsedChannelCliSegment = {
  readonly action: ChannelCliAction
  readonly flags: Readonly<Record<string, string>>
  readonly inputObj: Record<string, unknown> | undefined
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function baseName(token: string): string {
  const normalized = token.replaceAll('\\', '/')
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
}

function isCordisXCliToken(token: string): boolean {
  const base = baseName(token).toLowerCase()
  return base === 'cordisx'
    || base === 'cordisx.js'
    || base === 'cordisx.mjs'
    || base === 'cordisx-cli'
    || base === 'cordisx-cli.js'
    || base === 'cordisx-cli.mjs'
    || base === 'cli.js'
    || base === 'cli.mjs'
    || base === 'cli.cjs'
}

function parseJsonObjectSafe(raw: string | undefined): Record<string, unknown> | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  const unwrapped = /^```(?:json)?\s*([\s\S]*?)\s*```$/iu.exec(trimmed)?.[1]?.trim() ?? trimmed
  if (!unwrapped.startsWith('{')) return undefined
  try {
    return asRecord(JSON.parse(unwrapped))
  } catch {
    return undefined
  }
}

/** Extract all heredoc bodies (`<<'EOF' ... EOF`, `<<-EOF ... EOF`, etc.) from a shell script. */
function extractHeredocBodies(script: string): readonly string[] {
  const normalized = script.replace(/\r\n/gu, '\n')
  const lines = normalized.split('\n')
  const bodies: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    const match = /<<(-?)\s*(?:'([^'\s]+)'|"([^"\s]+)"|\\?([A-Za-z0-9_.-]+))/u.exec(line)
    if (!match) {
      i += 1
      continue
    }
    const stripTabs = match[1] === '-'
    const delimiter = match[2] ?? match[3] ?? match[4] ?? ''
    if (!delimiter) {
      i += 1
      continue
    }
    const bodyLines: string[] = []
    i += 1
    while (i < lines.length) {
      const candidate = stripTabs ? lines[i]!.replace(/^\t+/u, '') : lines[i]!
      if (candidate.trimEnd() === delimiter || candidate.trimEnd() === `${delimiter})`) {
        i += 1
        break
      }
      bodyLines.push(candidate)
      i += 1
    }
    const body = bodyLines.join('\n').trim()
    if (body) bodies.push(body)
  }
  return bodies
}

/** Extract shell variable assignments (`VAR='...'` or `VAR=$(cat <<'EOF'\n...\nEOF\n)`). */
function extractShellVariableValues(script: string): ReadonlyMap<string, string> {
  const vars = new Map<string, string>()
  const normalized = script.replace(/\r\n/gu, '\n')
  const lines = normalized.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    const assignMatch =
      /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=\$\(\s*cat\s+<<(-?)\s*(?:'([^'\s]+)'|"([^"\s]+)"|\\?([A-Za-z0-9_.-]+))/u
        .exec(line)
    if (!assignMatch) continue
    const varName = assignMatch[1]!
    const stripTabs = assignMatch[2] === '-'
    const delim = assignMatch[3] ?? assignMatch[4] ?? assignMatch[5] ?? ''
    if (!delim) continue
    const bodyLines: string[] = []
    let j = i + 1
    while (j < lines.length) {
      const candidate = stripTabs ? lines[j]!.replace(/^\t+/u, '') : lines[j]!
      if (candidate.trim() === delim || candidate.trim() === `${delim})`) {
        break
      }
      bodyLines.push(candidate)
      j += 1
    }
    const content = bodyLines.join('\n').trim()
    if (content) vars.set(varName, content)
    i = j
  }

  const singleQuoteAssignRe = /(?:^|[;\n])\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)='((?:[^']|'\\''|'"'"')*)'/gu
  for (const m of normalized.matchAll(singleQuoteAssignRe)) {
    const varName = m[1]
    const raw = m[2]
    if (varName && raw !== undefined) {
      vars.set(varName, raw.replaceAll(`'\\''`, "'").replaceAll(`'"'"'`, "'"))
    }
  }
  return vars
}

/** Tokenize a POSIX shell script into command segments split by `;`, `&&`, `||`, `|`, and `\n`. */
function tokenizeShellSegments(commandLine: string): readonly ShellSegment[] {
  const normalized = commandLine.replace(/\r\n/gu, '\n').replace(/\\\n/gu, ' ')
  const segments: ShellSegment[] = []
  let current: string[] = []
  let separatorBefore: string | undefined
  let token = ''
  let hasToken = false
  let quote: "'" | '"' | undefined

  const pushToken = () => {
    if (!hasToken) return
    current.push(token)
    token = ''
    hasToken = false
  }
  const pushSegment = (nextSep?: string) => {
    pushToken()
    if (current.length > 0) {
      segments.push({ tokens: current, ...(separatorBefore ? { separatorBefore } : {}) })
      current = []
    }
    separatorBefore = nextSep
  }

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]!
    if (quote === "'") {
      if (ch === "'") quote = undefined
      else token += ch
      continue
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = undefined
      } else if (ch === '\\' && i + 1 < normalized.length) {
        const next = normalized[i + 1]!
        if (next === '"' || next === '\\' || next === '$' || next === '`') {
          token += next
          i += 1
        } else {
          token += ch
        }
      } else {
        token += ch
      }
      continue
    }
    if (ch === "'") {
      quote = "'"
      hasToken = true
      continue
    }
    if (ch === '"') {
      quote = '"'
      hasToken = true
      continue
    }
    if (ch === '\\' && i + 1 < normalized.length) {
      token += normalized[i + 1]!
      hasToken = true
      i += 1
      continue
    }
    if (ch === '\n') {
      pushSegment('\n')
      continue
    }
    if (/\s/u.test(ch)) {
      pushToken()
      continue
    }
    const next = normalized[i + 1]
    if (ch === ';' || ch === '|' || ch === '&') {
      let sep = ch
      if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
        sep = `${ch}${next}`
        i += 1
      }
      pushSegment(sep)
      continue
    }
    token += ch
    hasToken = true
  }
  pushSegment()
  return segments
}

function readFlagFromTokens(tokens: readonly string[], flagName: string): string | undefined {
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    if (tok === flagName) {
      const next = tokens[i + 1]
      if (next !== undefined && !next.startsWith('--')) return next
      return undefined
    }
    if (tok.startsWith(`${flagName}=`)) {
      return tok.slice(flagName.length + 1)
    }
  }
  return undefined
}

function findChannelActionInTokens(
  tokens: readonly string[],
): { readonly action: ChannelCliAction; readonly argStartIndex: number } | undefined {
  let index = 0
  while (index < tokens.length) {
    const part = tokens[index]!
    if (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(part)) {
      index += 1
      continue
    }
    const lowerBase = baseName(part).toLowerCase()
    if (EXECUTABLE_WRAPPERS.has(lowerBase)) {
      index += 1
      while (index < tokens.length && tokens[index]!.startsWith('-')) {
        index += 1
      }
      continue
    }
    break
  }
  const binary = tokens[index]
  if (!binary || !isCordisXCliToken(binary)) return undefined
  if (tokens[index + 1] !== 'channel') return undefined
  const sub = tokens[index + 2]?.toLowerCase()
  if (!sub || !CHANNEL_SUBCOMMANDS.has(sub as ChannelCliAction)) return undefined
  return { action: sub as ChannelCliAction, argStartIndex: index + 3 }
}

/** Read a shell flag value such as `--input '...'` or `--profile default` cleanly without eval. */
export function extractShellFlagValue(commandLine: string, flagName: string): string | undefined {
  const segments = tokenizeShellSegments(commandLine)
  const targetSegment = segments.find(seg => findChannelActionInTokens(seg.tokens) !== undefined)
  if (targetSegment) {
    const fromTarget = readFlagFromTokens(targetSegment.tokens, flagName)
    if (fromTarget !== undefined) return fromTarget
  }
  for (const seg of segments) {
    const val = readFlagFromTokens(seg.tokens, flagName)
    if (val !== undefined) return val
  }
  return undefined
}

function extractPipedJsonBefore(
  segments: readonly ShellSegment[],
  channelSegIndex: number,
): Record<string, unknown> | undefined {
  const seg = segments[channelSegIndex]
  if (!seg || seg.separatorBefore !== '|' || channelSegIndex === 0) return undefined
  const prev = segments[channelSegIndex - 1]
  if (!prev || prev.tokens.length === 0) return undefined
  const cmd = baseName(prev.tokens[0]!).toLowerCase()
  if (cmd === 'echo' || cmd === 'printf') {
    for (let i = prev.tokens.length - 1; i >= 1; i -= 1) {
      const parsed = parseJsonObjectSafe(prev.tokens[i])
      if (parsed) return parsed
    }
  }
  return undefined
}

function resolveInputObject(input: {
  readonly rawInputFlag: string | undefined
  readonly commandSource: string
  readonly segments: readonly ShellSegment[]
  readonly channelSegIndex: number
  readonly stdinText?: string
}): Record<string, unknown> | undefined {
  const { rawInputFlag, commandSource, segments, channelSegIndex, stdinText } = input
  const direct = parseJsonObjectSafe(rawInputFlag)
  if (direct) return direct

  if (rawInputFlag) {
    const varMatch = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/u.exec(rawInputFlag.trim())
    if (varMatch?.[1]) {
      const vars = extractShellVariableValues(commandSource)
      const resolved = parseJsonObjectSafe(vars.get(varMatch[1]))
      if (resolved) return resolved
    }
  }

  const piped = extractPipedJsonBefore(segments, channelSegIndex)
  if (piped) return piped

  const heredocs = extractHeredocBodies(commandSource)
  for (let i = heredocs.length - 1; i >= 0; i -= 1) {
    const parsed = parseJsonObjectSafe(heredocs[i])
    if (parsed) return parsed
  }

  if (stdinText) {
    const fromStdin = parseJsonObjectSafe(stdinText)
    if (fromStdin) return fromStdin
  }
  return undefined
}

/** Locate the CordisX `channel send|send-many|ask|reaction` segment and parse its non-sensitive flags & input JSON. */
export function parseChannelCliCommand(
  commandSource: string,
  stdinText?: string,
): ParsedChannelCliSegment | undefined {
  const segments = tokenizeShellSegments(commandSource)
  for (let segIdx = 0; segIdx < segments.length; segIdx += 1) {
    const seg = segments[segIdx]!
    const match = findChannelActionInTokens(seg.tokens)
    if (!match) continue

    const flags: Record<string, string> = {}
    let rawInputFlag: string | undefined
    for (let i = match.argStartIndex; i < seg.tokens.length; i += 1) {
      const arg = seg.tokens[i]!
      if (!arg.startsWith('--')) continue
      const eq = arg.indexOf('=')
      const flagName = eq >= 0 ? arg.slice(0, eq) : arg
      const inlineValue = eq >= 0 ? arg.slice(eq + 1) : undefined
      if (SENSITIVE_FLAG_NAMES.has(flagName)) {
        if (inlineValue === undefined && i + 1 < seg.tokens.length) i += 1
        continue
      }
      let value = inlineValue
      if (value === undefined && i + 1 < seg.tokens.length && !seg.tokens[i + 1]!.startsWith('--')) {
        value = seg.tokens[i + 1]!
        i += 1
      }
      if (value === undefined) continue
      if (flagName === '--input') rawInputFlag = value
      else flags[flagName.slice(2)] = value
    }

    const inputObj = resolveInputObject({
      rawInputFlag,
      commandSource,
      segments,
      channelSegIndex: segIdx,
      stdinText,
    })
    return { action: match.action, flags, inputObj }
  }
  return undefined
}
