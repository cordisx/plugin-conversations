import type { CordisXSessionSummary } from 'cordisx/contracts'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import type { ConversationSection, OrganizationState } from './organization.js'
import { displayTitle } from './prefix.js'
import { resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import { key } from './session.js'

export const SIDEBAR_DISPLAY_RULES_KEY = 'cordisx.conversations.display-rules.v1'
export const MAX_DISPLAY_RULE_PATTERN_LENGTH = 200
export const MAX_DISPLAY_RULES = 50

export type DisplayRuleTarget = 'group' | 'title' | 'cwd' | 'runtime' | 'provider'
export type DisplayRuleAction = 'hide' | 'only'
export type DisplayRuleMatch = 'contains' | 'prefix' | 'exact' | 'regex'

export type SidebarDisplayRule = {
  readonly id: string
  readonly enabled: boolean
  readonly target: DisplayRuleTarget
  readonly action: DisplayRuleAction
  readonly match: DisplayRuleMatch
  readonly pattern: string
}

const VALID_TARGETS = new Set<string>(['group', 'title', 'cwd', 'runtime', 'provider'])
const VALID_ACTIONS = new Set<string>(['hide', 'only'])
const VALID_MATCHES = new Set<string>(['contains', 'prefix', 'exact', 'regex'])

export function validateDisplayRulePattern(
  match: DisplayRuleMatch,
  pattern: string,
): { readonly valid: boolean; readonly reason?: 'empty' | 'too-long' | 'invalid-regex' } {
  const trimmed = pattern.trim()
  if (!trimmed) return { valid: false, reason: 'empty' }
  if (trimmed.length > MAX_DISPLAY_RULE_PATTERN_LENGTH) return { valid: false, reason: 'too-long' }
  if (match === 'regex') {
    try {
      new RegExp(trimmed, 'iu')
    } catch {
      return { valid: false, reason: 'invalid-regex' }
    }
  }
  return { valid: true }
}

export function matchesDisplayRule(rule: SidebarDisplayRule, candidate: string): boolean {
  const pattern = rule.pattern.trim()
  if (!pattern || pattern.length > MAX_DISPLAY_RULE_PATTERN_LENGTH) return false
  const haystack = candidate.trim()
  if (!haystack) return false
  if (rule.match === 'regex') {
    try {
      return new RegExp(pattern, 'iu').test(haystack)
    } catch {
      return false
    }
  }
  const left = haystack.toLowerCase()
  const right = pattern.toLowerCase()
  if (rule.match === 'exact') return left === right
  if (rule.match === 'prefix') return left.startsWith(right)
  return left.includes(right)
}

function getBrowserStorage(): Storage | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined
  } catch {
    return undefined
  }
}

export function normalizeDisplayRule(raw: unknown): SidebarDisplayRule | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  if (typeof record.id !== 'string' || !record.id.trim()) return undefined
  if (typeof record.enabled !== 'boolean') return undefined
  if (typeof record.target !== 'string' || !VALID_TARGETS.has(record.target)) return undefined
  if (typeof record.action !== 'string' || !VALID_ACTIONS.has(record.action)) return undefined
  if (typeof record.match !== 'string' || !VALID_MATCHES.has(record.match)) return undefined
  if (typeof record.pattern !== 'string') return undefined
  return {
    id: record.id.trim().slice(0, 80),
    enabled: record.enabled,
    target: record.target as DisplayRuleTarget,
    action: record.action as DisplayRuleAction,
    match: record.match as DisplayRuleMatch,
    pattern: record.pattern.slice(0, MAX_DISPLAY_RULE_PATTERN_LENGTH),
  }
}

export function readSidebarDisplayRules(storage?: Pick<Storage, 'getItem'>): readonly SidebarDisplayRule[] {
  const store = storage ?? getBrowserStorage()
  if (!store) return []
  try {
    const raw = store.getItem(SIDEBAR_DISPLAY_RULES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const out: SidebarDisplayRule[] = []
    for (const item of parsed) {
      const normalized = normalizeDisplayRule(item)
      if (normalized) out.push(normalized)
      if (out.length >= MAX_DISPLAY_RULES) break
    }
    return out
  } catch {
    return []
  }
}

export function writeSidebarDisplayRules(
  rules: readonly SidebarDisplayRule[],
  storage?: Pick<Storage, 'setItem'>,
): void {
  const store = storage ?? getBrowserStorage()
  if (!store) return
  try {
    store.setItem(SIDEBAR_DISPLAY_RULES_KEY, JSON.stringify(rules.slice(0, MAX_DISPLAY_RULES)))
  } catch {
    /* localStorage may be unavailable in restricted contexts. */
  }
}

export function createRuleId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `rule-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  }
}

/** Add (or re-enable) a 1-click exact hide-group rule for the given group label. */
export function addHideGroupRule(
  rules: readonly SidebarDisplayRule[],
  groupLabel: string,
): readonly SidebarDisplayRule[] {
  const clean = groupLabel.trim().slice(0, MAX_DISPLAY_RULE_PATTERN_LENGTH)
  if (!clean) return rules
  const lower = clean.toLowerCase()
  const existingIndex = rules.findIndex(
    rule =>
      rule.target === 'group'
      && rule.action === 'hide'
      && rule.match === 'exact'
      && rule.pattern.trim().toLowerCase() === lower,
  )
  if (existingIndex >= 0) {
    return rules.map((rule, idx) => (idx === existingIndex ? { ...rule, enabled: true } : rule))
  }
  const nextRule: SidebarDisplayRule = {
    id: createRuleId(),
    enabled: true,
    target: 'group',
    action: 'hide',
    match: 'exact',
    pattern: clean,
  }
  return [...rules.slice(0, MAX_DISPLAY_RULES - 1), nextRule]
}

function sessionCandidatesForTarget(
  target: Exclude<DisplayRuleTarget, 'group'>,
  session: CordisXSessionSummary,
  org: OrganizationState,
  runtimeTargets: readonly RuntimeTarget[],
): readonly string[] {
  if (target === 'title') {
    const customTitle = org.sessions[key(session.ref)]?.customTitle
    const nativeTitle = displayTitle(session.title, session.ref.remoteSessionId)
    return [customTitle, nativeTitle].filter((v): v is string => Boolean(v && v.trim()))
  }
  if (target === 'cwd') {
    return session.cwd?.trim() ? [session.cwd.trim()] : []
  }
  if (target === 'runtime') {
    const resolved = resolveSessionRuntime(runtimeTargets, session)
    const native = readNativeSessionMetadata(session)
    return [...new Set([resolved?.runtimeId, resolved?.runtimeLabel, native.runtimeId, native.runtimeLabel])]
      .filter((v): v is string => Boolean(v && v.trim()))
  }
  return [...new Set([session.ref.providerId, session.model.providerId, session.hostId])]
    .filter((v): v is string => Boolean(v && v.trim()))
}

function ruleMatchesSession(
  rule: SidebarDisplayRule,
  session: CordisXSessionSummary,
  org: OrganizationState,
  runtimeTargets: readonly RuntimeTarget[],
): boolean {
  if (rule.target === 'group') return false
  const candidates = sessionCandidatesForTarget(rule.target, session, org, runtimeTargets)
  return candidates.some(candidate => matchesDisplayRule(rule, candidate))
}

export type DisplayRulesFilterResult = {
  readonly sections: readonly ConversationSection[]
  readonly activeRuleCount: number
  readonly hiddenGroupCount: number
  readonly hiddenSessionCount: number
  readonly totalHiddenCount: number
}

/**
 * Filter conversation sections using enabled, valid display rules.
 * Group rules filter whole sections by label; session rules filter items by title/cwd/runtime/provider.
 */
export function applyDisplayRulesToSections(input: {
  readonly sections: readonly ConversationSection[]
  readonly rules: readonly SidebarDisplayRule[]
  readonly bypass?: boolean
  readonly org: OrganizationState
  readonly runtimeTargets: readonly RuntimeTarget[]
}): DisplayRulesFilterResult {
  const { sections, rules, bypass = false, org, runtimeTargets } = input
  const enabledValidRules = rules.filter(r => r.enabled && validateDisplayRulePattern(r.match, r.pattern).valid)
  if (bypass || enabledValidRules.length === 0) {
    return {
      sections,
      activeRuleCount: enabledValidRules.length,
      hiddenGroupCount: 0,
      hiddenSessionCount: 0,
      totalHiddenCount: 0,
    }
  }

  const groupOnlyRules = enabledValidRules.filter(r => r.target === 'group' && r.action === 'only')
  const groupHideRules = enabledValidRules.filter(r => r.target === 'group' && r.action === 'hide')
  const sessionOnlyRules = enabledValidRules.filter(r => r.target !== 'group' && r.action === 'only')
  const sessionHideRules = enabledValidRules.filter(r => r.target !== 'group' && r.action === 'hide')

  const filteredSections: ConversationSection[] = []
  let hiddenGroupCount = 0
  let hiddenSessionCount = 0

  for (const section of sections) {
    const allowedByGroupOnly = groupOnlyRules.length === 0
      || groupOnlyRules.some(rule => matchesDisplayRule(rule, section.label))
    const hiddenByGroupHide = groupHideRules.some(rule => matchesDisplayRule(rule, section.label))
    if (!allowedByGroupOnly || hiddenByGroupHide) {
      hiddenGroupCount += 1
      hiddenSessionCount += section.items.length
      continue
    }

    if (sessionOnlyRules.length === 0 && sessionHideRules.length === 0) {
      filteredSections.push(section)
      continue
    }

    const survivingItems = section.items.filter(session => {
      const allowedByOnly = sessionOnlyRules.length === 0
        || sessionOnlyRules.some(rule => ruleMatchesSession(rule, session, org, runtimeTargets))
      if (!allowedByOnly) return false
      return !sessionHideRules.some(rule => ruleMatchesSession(rule, session, org, runtimeTargets))
    })
    const removedHere = section.items.length - survivingItems.length
    hiddenSessionCount += removedHere

    // Omit sections that became empty due to session filtering (keep pre-existing empty custom groups).
    if (section.items.length > 0 && survivingItems.length === 0) {
      continue
    }
    filteredSections.push(
      removedHere > 0 ? { ...section, items: survivingItems } : section,
    )
  }

  const totalHiddenCount = hiddenSessionCount > 0 ? hiddenSessionCount : hiddenGroupCount
  return {
    sections: filteredSections,
    activeRuleCount: enabledValidRules.length,
    hiddenGroupCount,
    hiddenSessionCount,
    totalHiddenCount,
  }
}
