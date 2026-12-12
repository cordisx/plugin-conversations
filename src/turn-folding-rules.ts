import type { CordisXTaskContentItem } from 'cordisx/contracts'
import { resolveActivityProjection, type ResolvedActivityProjection } from './history-activity.js'
import { createRuleId, MAX_DISPLAY_RULE_PATTERN_LENGTH, validateDisplayRulePattern } from './sidebar-display-rules.js'
import { parseToolActivityDisplay } from './tool-activity-format.js'

export const TURN_FOLDING_RULES_KEY = 'cordisx.conversations.turn-folding-rules.v1'
export const MAX_TURN_FOLDING_RULES = 50

export type TurnFoldingRuleField = 'toolName' | 'command' | 'summary'
export type TurnFoldingRuleMatch = 'contains' | 'prefix' | 'exact' | 'regex'

export type TurnFoldingRule = {
  readonly id: string
  readonly enabled: boolean
  readonly builtIn?: boolean
  readonly label?: string
  readonly field: TurnFoldingRuleField
  readonly match: TurnFoldingRuleMatch
  readonly pattern: string
}

const VALID_FIELDS = new Set<string>(['toolName', 'command', 'summary'])
const VALID_MATCHES = new Set<string>(['contains', 'prefix', 'exact', 'regex'])

/** Editable & toggleable built-in defaults for outbound messaging and cross-task delegation tools. */
export const DEFAULT_TURN_FOLDING_RULES: readonly TurnFoldingRule[] = [
  {
    id: 'builtin-feishu-lark-tool',
    enabled: true,
    builtIn: true,
    label: '飞书 / Lark 发送工具',
    field: 'toolName',
    match: 'regex',
    pattern:
      '(?:^|[._:/ -])(?:(?:feishu|lark|larkmate|channel|im)[._:/ -]+(?:(?:im|messages?)[._:/ -]+)?(?:send|reply)|(?:send|reply)[._:/ -]+(?:feishu|lark|im|channel))(?:$|[._:/ -])',
  },
  {
    id: 'builtin-feishu-lark-cmd',
    enabled: true,
    builtIn: true,
    label: '飞书 / Lark / Channel 发送指令',
    field: 'command',
    match: 'regex',
    pattern:
      '\\b(?:(?:lark-cli\\s+im\\s+(?:\\+?messages[-_\\s]+)?|larkmate\\s+|feishu(?:[-_]?cli)?\\s+(?:im\\s+)?)(?:send|reply)|(?:cordisx|cli\\.[cm]?js)[\'"]?\\s+channel\\s+(?:send(?:-many)?|ask|reply))\\b',
  },
  {
    id: 'builtin-cross-task-tool',
    enabled: true,
    builtIn: true,
    label: '跨任务 / Agent 消息工具',
    field: 'toolName',
    match: 'regex',
    pattern:
      '(?:^|[._:/ -])(?:send[_.-]?(?:message|to[_.-]?session)|post[_.-]?message|spawn[_.-]?agent|dispatch[_.-]?task|handoff|(?:tasks?|chats?|agents?)[._:/ -]+(?:send|message))(?:$|[._:/ -])',
  },
  {
    id: 'builtin-cross-task-cmd',
    enabled: true,
    builtIn: true,
    label: '跨任务 / Agent CLI 指令',
    field: 'command',
    match: 'regex',
    pattern:
      '\\b(?:cordisx\\s+tasks?\\s+send|codex\\s+chats\\s+send|send-to-session|tasks\\.send\\s*\\(|(?:[a-z0-9_]+_)?(?:send_message|dispatch_task)\\s*\\(|dispatch_task\\s+\\S)',
  },
]

const DEFAULT_RULE_BY_ID = new Map(DEFAULT_TURN_FOLDING_RULES.map(rule => [rule.id, rule]))

/** Legacy v1 built-in patterns that were overly broad (e.g. matching bare `飞书` or non-send Lark doc reads). */
const LEGACY_BUILTIN_PATTERNS: Readonly<Record<string, readonly string[]>> = {
  'builtin-feishu-lark-tool': ['\\b(?:feishu|lark|im[_.-]?message|send[_.-]?im)\\b|channel[._:/ -]*send|飞书'],
  'builtin-feishu-lark-cmd': [
    'lark-cli\\s+im\\s+\\+messages-send|feishu.*send|飞书',
    '\\b(?:lark-cli\\s+im\\s+(?:\\+?messages[-_\\s]+)?(?:send|reply)|larkmate\\s+(?:send|reply)|cordisx\\s+channel\\s+(?:send|reply)|feishu(?:[-_]?cli)?\\s+(?:im\\s+)?(?:send|reply))\\b',
  ],
  'builtin-cross-task-tool': [
    '\\b(?:send[_.-]?message|spawn[_.-]?agent|handoff|post[_.-]?message)\\b|(?:task|chats|agent)[._:/ -]*(?:send|message)',
  ],
  'builtin-cross-task-cmd': ['cordisx\\s+task\\s+send|codex\\s+chats\\s+send|发送到其他任务|发送给其他任务'],
}

function migrateLegacyBuiltInRule(rule: TurnFoldingRule): TurnFoldingRule {
  if (!rule.builtIn) return rule
  const currentDefault = DEFAULT_RULE_BY_ID.get(rule.id)
  const legacyPatterns = LEGACY_BUILTIN_PATTERNS[rule.id]
  if (!currentDefault || !legacyPatterns) return rule
  if (!legacyPatterns.includes(rule.pattern)) return rule
  return {
    ...rule,
    pattern: currentDefault.pattern,
  }
}

const dynamicRuleRegistry = new Map<string, TurnFoldingRule>()
const listeners = new Set<() => void>()

function notifyListeners() {
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch { /* Isolate subscriber failures. */ }
  }
}

export function subscribeTurnFoldingRules(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Register an optional dynamic extension/runtime rule at runtime (disposable). */
export function registerDynamicTurnFoldingRule(rule: TurnFoldingRule): () => void {
  const normalized = normalizeTurnFoldingRule(rule)
  if (!normalized) return () => {}
  dynamicRuleRegistry.set(normalized.id, normalized)
  notifyListeners()
  return () => {
    dynamicRuleRegistry.delete(normalized.id)
    notifyListeners()
  }
}

export function listRegisteredDynamicTurnFoldingRules(): readonly TurnFoldingRule[] {
  return [...dynamicRuleRegistry.values()]
}

function getBrowserStorage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined
  } catch {
    return undefined
  }
}

export function normalizeTurnFoldingRule(raw: unknown): TurnFoldingRule | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const rec = raw as Record<string, unknown>
  if (typeof rec.id !== 'string' || !rec.id.trim()) return undefined
  if (typeof rec.enabled !== 'boolean') return undefined
  if (typeof rec.field !== 'string' || !VALID_FIELDS.has(rec.field)) return undefined
  if (typeof rec.match !== 'string' || !VALID_MATCHES.has(rec.match)) return undefined
  if (typeof rec.pattern !== 'string') return undefined
  const label = typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim().slice(0, 80) : undefined
  return {
    id: rec.id.trim().slice(0, 80),
    enabled: rec.enabled,
    ...(rec.builtIn === true ? { builtIn: true } : {}),
    ...(label ? { label } : {}),
    field: rec.field as TurnFoldingRuleField,
    match: rec.match as TurnFoldingRuleMatch,
    pattern: rec.pattern.slice(0, MAX_DISPLAY_RULE_PATTERN_LENGTH),
  }
}

export function readTurnFoldingRules(storage?: Pick<Storage, 'getItem'>): readonly TurnFoldingRule[] {
  const store = storage ?? getBrowserStorage()
  if (!store) return DEFAULT_TURN_FOLDING_RULES
  try {
    const raw = store.getItem(TURN_FOLDING_RULES_KEY)
    if (raw === null) return DEFAULT_TURN_FOLDING_RULES
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return DEFAULT_TURN_FOLDING_RULES
    const out: TurnFoldingRule[] = []
    for (const item of parsed) {
      const normalized = normalizeTurnFoldingRule(item)
      if (normalized) out.push(migrateLegacyBuiltInRule(normalized))
      if (out.length >= MAX_TURN_FOLDING_RULES) break
    }
    return out
  } catch {
    return DEFAULT_TURN_FOLDING_RULES
  }
}

export function writeTurnFoldingRules(
  rules: readonly TurnFoldingRule[],
  storage?: Pick<Storage, 'setItem'>,
): void {
  const store = storage ?? getBrowserStorage()
  if (store) {
    try {
      store.setItem(TURN_FOLDING_RULES_KEY, JSON.stringify(rules.slice(0, MAX_TURN_FOLDING_RULES)))
    } catch { /* localStorage may be unavailable. */ }
  }
  notifyListeners()
}

export function resetTurnFoldingRules(storage?: Pick<Storage, 'setItem'>): readonly TurnFoldingRule[] {
  writeTurnFoldingRules(DEFAULT_TURN_FOLDING_RULES, storage)
  return DEFAULT_TURN_FOLDING_RULES
}

function matchCandidate(match: TurnFoldingRuleMatch, patternRaw: string, candidateRaw: string): boolean {
  const pattern = patternRaw.trim()
  const candidate = candidateRaw.trim()
  if (!pattern || !candidate || pattern.length > MAX_DISPLAY_RULE_PATTERN_LENGTH) return false
  if (match === 'regex') {
    try {
      return new RegExp(pattern, 'iu').test(candidate)
    } catch {
      return false
    }
  }
  const left = candidate.toLowerCase()
  const right = pattern.toLowerCase()
  if (match === 'exact') return left === right
  if (match === 'prefix') return left.startsWith(right)
  return left.includes(right)
}

function candidateForField(
  field: TurnFoldingRuleField,
  item: CordisXTaskContentItem,
  projection?: ResolvedActivityProjection,
): string {
  if (field === 'toolName') return projection?.name ?? ''
  const text = item.text ?? ''
  if (field === 'command') {
    const parsed = parseToolActivityDisplay(item, projection ?? { source: 'legacy', kind: 'tool' })
    const commandSource = parsed.commandLine ?? parsed.argsText ?? ''
    return commandSource.split(/\r?\n/u).slice(0, 6).join('\n').slice(0, 600)
  }
  return [projection?.name, text.slice(0, 1200)].filter(Boolean).join('\n')
}

export function matchesTurnFoldingRule(
  rule: TurnFoldingRule,
  item: CordisXTaskContentItem,
  projection?: ResolvedActivityProjection,
): boolean {
  if (!rule.enabled) return false
  if (!validateDisplayRulePattern(rule.match, rule.pattern).valid) return false
  const candidate = candidateForField(rule.field, item, projection)
  return matchCandidate(rule.match, rule.pattern, candidate)
}

export function isToolUnfoldedByRules(
  item: CordisXTaskContentItem,
  projection?: ResolvedActivityProjection,
  rules?: readonly TurnFoldingRule[],
  extraRules?: readonly TurnFoldingRule[],
): boolean {
  const resolved = projection ?? resolveActivityProjection(item, 'completed', false)
  if (resolved.kind !== 'tool') return false
  const effectiveRules = [
    ...(rules ?? readTurnFoldingRules()),
    ...listRegisteredDynamicTurnFoldingRules(),
    ...(extraRules ?? []),
  ]
  return effectiveRules.some(rule => matchesTurnFoldingRule(rule, item, resolved))
}

export function isExactToolKeptUnfolded(rules: readonly TurnFoldingRule[], toolName: string): boolean {
  const lower = toolName.trim().toLowerCase()
  if (!lower) return false
  return rules.some(
    rule =>
      rule.enabled
      && rule.field === 'toolName'
      && rule.match === 'exact'
      && rule.pattern.trim().toLowerCase() === lower,
  )
}

/** 1-click toggle from tool context menu: keep exact tool name unfolded or restore default folding. */
export function toggleKeepToolUnfoldedRule(
  rules: readonly TurnFoldingRule[],
  toolName: string,
): { readonly rules: readonly TurnFoldingRule[]; readonly keptUnfolded: boolean } {
  const clean = toolName.trim().slice(0, MAX_DISPLAY_RULE_PATTERN_LENGTH)
  if (!clean) return { rules, keptUnfolded: false }
  const lower = clean.toLowerCase()
  const existingIndex = rules.findIndex(
    rule => rule.field === 'toolName' && rule.match === 'exact' && rule.pattern.trim().toLowerCase() === lower,
  )
  if (existingIndex >= 0) {
    const existing = rules[existingIndex]!
    if (existing.enabled) {
      return {
        rules: rules.filter((_, idx) => idx !== existingIndex),
        keptUnfolded: false,
      }
    }
    return {
      rules: rules.map((rule, idx) => (idx === existingIndex ? { ...rule, enabled: true } : rule)),
      keptUnfolded: true,
    }
  }
  const nextRule: TurnFoldingRule = {
    id: createRuleId(),
    enabled: true,
    label: clean,
    field: 'toolName',
    match: 'exact',
    pattern: clean,
  }
  return {
    rules: [...rules.slice(0, MAX_TURN_FOLDING_RULES - 1), nextRule],
    keptUnfolded: true,
  }
}
