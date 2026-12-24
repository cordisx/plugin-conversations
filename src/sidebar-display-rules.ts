import type { CordisXSessionSummary } from 'cordisx/contracts'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import type { ConversationSection, OrganizationState } from './organization.js'
import { displayTitle } from './prefix.js'
import { resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import { key } from './session.js'

export const SIDEBAR_DISPLAY_RULES_KEY = 'cordisx.conversations.display-rules.v1'
export const MAX_DISPLAY_RULE_PATTERN_LENGTH = 200
export const MAX_DISPLAY_RULES = 50

export type DisplayRulesMode = 'blacklist' | 'whitelist'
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

export type SidebarDisplayRulesConfig = {
  readonly mode: DisplayRulesMode
  readonly rules: readonly SidebarDisplayRule[]
}

const VALID_MODES = new Set<string>(['blacklist', 'whitelist'])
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
  if (typeof record.match !== 'string' || !VALID_MATCHES.has(record.match)) return undefined
  if (typeof record.pattern !== 'string') return undefined
  const action = typeof record.action === 'string' && VALID_ACTIONS.has(record.action)
    ? (record.action as DisplayRuleAction)
    : 'hide'
  return {
    id: record.id.trim().slice(0, 80),
    enabled: record.enabled,
    target: record.target as DisplayRuleTarget,
    action,
    match: record.match as DisplayRuleMatch,
    pattern: record.pattern.slice(0, MAX_DISPLAY_RULE_PATTERN_LENGTH),
  }
}

function normalizeRuleArray(items: readonly unknown[]): readonly SidebarDisplayRule[] {
  const out: SidebarDisplayRule[] = []
  for (const item of items) {
    const normalized = normalizeDisplayRule(item)
    if (normalized) out.push(normalized)
    if (out.length >= MAX_DISPLAY_RULES) break
  }
  return out
}

/**
 * Read display rules config (mode + rules) from localStorage with seamless migration from
 * legacy array-only `cordisx.conversations.display-rules.v1` payloads.
 */
export function readSidebarDisplayRulesConfig(
  storage?: Pick<Storage, 'getItem'>,
): SidebarDisplayRulesConfig {
  const store = storage ?? getBrowserStorage()
  if (!store) return { mode: 'blacklist', rules: [] }
  try {
    const raw = store.getItem(SIDEBAR_DISPLAY_RULES_KEY)
    if (!raw) return { mode: 'blacklist', rules: [] }
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed)) {
      const rules = normalizeRuleArray(parsed)
      const enabled = rules.filter(r => r.enabled)
      const inferredMode: DisplayRulesMode = enabled.length > 0 && enabled.every(r => r.action === 'only')
        ? 'whitelist'
        : 'blacklist'
      return { mode: inferredMode, rules }
    }
    if (parsed && typeof parsed === 'object') {
      const rec = parsed as Record<string, unknown>
      const mode: DisplayRulesMode = typeof rec.mode === 'string' && VALID_MODES.has(rec.mode)
        ? (rec.mode as DisplayRulesMode)
        : 'blacklist'
      const rules = Array.isArray(rec.rules) ? normalizeRuleArray(rec.rules) : []
      return { mode, rules }
    }
    return { mode: 'blacklist', rules: [] }
  } catch {
    return { mode: 'blacklist', rules: [] }
  }
}

export function writeSidebarDisplayRulesConfig(
  config: SidebarDisplayRulesConfig,
  storage?: Pick<Storage, 'setItem'>,
): void {
  const store = storage ?? getBrowserStorage()
  if (!store) return
  try {
    store.setItem(
      SIDEBAR_DISPLAY_RULES_KEY,
      JSON.stringify({
        mode: config.mode,
        rules: config.rules.slice(0, MAX_DISPLAY_RULES),
      }),
    )
  } catch {
    /* localStorage may be unavailable in restricted contexts. */
  }
}

export function readSidebarDisplayRules(storage?: Pick<Storage, 'getItem'>): readonly SidebarDisplayRule[] {
  return readSidebarDisplayRulesConfig(storage).rules
}

export function writeSidebarDisplayRules(
  rules: readonly SidebarDisplayRule[],
  storage?: Pick<Storage, 'setItem'>,
): void {
  writeSidebarDisplayRulesConfig({ mode: 'blacklist', rules }, storage)
}

export function clearSidebarDisplayRulesStorage(storage?: Pick<Storage, 'removeItem'>): void {
  const store = storage ?? (() => {
    try {
      return typeof window !== 'undefined' ? window.localStorage : undefined
    } catch {
      return undefined
    }
  })()
  if (!store) return
  try {
    store.removeItem(SIDEBAR_DISPLAY_RULES_KEY)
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

/** Add or toggle an exact group rule matching the current display-rules mode (blacklist vs whitelist). */
export function toggleGroupRuleForMode(
  config: SidebarDisplayRulesConfig,
  groupLabel: string,
): SidebarDisplayRulesConfig {
  const clean = groupLabel.trim().slice(0, MAX_DISPLAY_RULE_PATTERN_LENGTH)
  if (!clean) return config
  const action: DisplayRuleAction = config.mode === 'whitelist' ? 'only' : 'hide'
  const lower = clean.toLowerCase()
  const existingIndex = config.rules.findIndex(
    rule =>
      rule.target === 'group'
      && rule.match === 'exact'
      && rule.pattern.trim().toLowerCase() === lower,
  )
  if (existingIndex >= 0) {
    if (config.mode === 'whitelist') {
      return {
        ...config,
        rules: config.rules.filter((_, idx) => idx !== existingIndex),
      }
    }
    return {
      ...config,
      rules: config.rules.map((rule, idx) => (idx === existingIndex ? { ...rule, enabled: true, action } : rule)),
    }
  }
  const nextRule: SidebarDisplayRule = {
    id: createRuleId(),
    enabled: true,
    target: 'group',
    action,
    match: 'exact',
    pattern: clean,
  }
  return {
    ...config,
    rules: [...config.rules.slice(0, MAX_DISPLAY_RULES - 1), nextRule],
  }
}

export function isGroupInWhitelist(config: SidebarDisplayRulesConfig, groupLabel: string): boolean {
  if (config.mode !== 'whitelist') return false
  const lower = groupLabel.trim().toLowerCase()
  if (!lower) return false
  return config.rules.some(
    rule =>
      rule.enabled && rule.target === 'group' && rule.match === 'exact' && rule.pattern.trim().toLowerCase() === lower,
  )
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

function countSectionSessions(section: ConversationSection): number {
  const childCount = section.children?.reduce((sum, child) => sum + child.items.length, 0) ?? 0
  return section.items.length + childCount
}

export type DisplayRulesFilterResult = {
  readonly sections: readonly ConversationSection[]
  readonly activeRuleCount: number
  readonly hiddenGroupCount: number
  readonly hiddenSessionCount: number
  readonly totalHiddenCount: number
}

/**
 * Filter conversation sections (including nested 3-level `project-root` children) using enabled,
 * valid display rules in either `blacklist` (hide matches), `whitelist` (show only matches), or
 * legacy per-rule action mode.
 */
export function applyDisplayRulesToSections(input: {
  readonly sections: readonly ConversationSection[]
  readonly rules: readonly SidebarDisplayRule[]
  readonly mode?: DisplayRulesMode
  readonly bypass?: boolean
  readonly org: OrganizationState
  readonly runtimeTargets: readonly RuntimeTarget[]
}): DisplayRulesFilterResult {
  const { sections, rules, mode, bypass = false, org, runtimeTargets } = input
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

  const effectiveAction = (rule: SidebarDisplayRule): DisplayRuleAction =>
    mode === 'whitelist' ? 'only' : mode === 'blacklist' ? 'hide' : rule.action

  const groupOnlyRules = enabledValidRules.filter(r => r.target === 'group' && effectiveAction(r) === 'only')
  const groupHideRules = enabledValidRules.filter(r => r.target === 'group' && effectiveAction(r) === 'hide')
  const sessionOnlyRules = enabledValidRules.filter(r => r.target !== 'group' && effectiveAction(r) === 'only')
  const sessionHideRules = enabledValidRules.filter(r => r.target !== 'group' && effectiveAction(r) === 'hide')

  let hiddenGroupCount = 0
  let hiddenSessionCount = 0

  const filterLeafSection = (section: ConversationSection): ConversationSection | undefined => {
    const allowedByGroupOnly = groupOnlyRules.length === 0
      || groupOnlyRules.some(rule => matchesDisplayRule(rule, section.label))
    const hiddenByGroupHide = groupHideRules.some(rule => matchesDisplayRule(rule, section.label))
    if (!allowedByGroupOnly || hiddenByGroupHide) {
      hiddenGroupCount += 1
      hiddenSessionCount += section.items.length
      return undefined
    }

    if (sessionOnlyRules.length === 0 && sessionHideRules.length === 0) {
      return section
    }

    const survivingItems = section.items.filter(session => {
      const allowedByOnly = sessionOnlyRules.length === 0
        || sessionOnlyRules.some(rule => ruleMatchesSession(rule, session, org, runtimeTargets))
      if (!allowedByOnly) return false
      return !sessionHideRules.some(rule => ruleMatchesSession(rule, session, org, runtimeTargets))
    })
    const removedHere = section.items.length - survivingItems.length
    hiddenSessionCount += removedHere

    if (section.items.length > 0 && survivingItems.length === 0) {
      return undefined
    }
    return removedHere > 0 ? { ...section, items: survivingItems } : section
  }

  const filteredSections: ConversationSection[] = []
  for (const section of sections) {
    if (section.children && section.children.length > 0) {
      const hiddenRoot = groupHideRules.some(rule => matchesDisplayRule(rule, section.label))
      if (hiddenRoot) {
        hiddenGroupCount += 1 + section.children.length
        hiddenSessionCount += countSectionSessions(section)
        continue
      }
      const rootAllowedDirectly = groupOnlyRules.length > 0
        && groupOnlyRules.some(rule => matchesDisplayRule(rule, section.label))
      const survivingChildren: ConversationSection[] = []
      for (const child of section.children) {
        if (rootAllowedDirectly) {
          const allowedChild = sessionOnlyRules.length === 0 && sessionHideRules.length === 0
            ? child
            : filterLeafSection({ ...child, label: section.label })
          if (allowedChild) survivingChildren.push({ ...allowedChild, label: child.label })
        } else {
          const nextChild = filterLeafSection(child)
          if (nextChild) survivingChildren.push(nextChild)
        }
      }
      const filteredLeaf = section.items.length > 0
        ? filterLeafSection({ ...section, children: undefined })
        : undefined
      const survivingItems = filteredLeaf ? filteredLeaf.items : []
      if (survivingChildren.length > 0 || survivingItems.length > 0) {
        const { children: _oldChildren, ...sectionRest } = section
        filteredSections.push({
          ...sectionRest,
          items: survivingItems,
          ...(survivingChildren.length > 0 ? { children: survivingChildren } : {}),
        })
      }
      continue
    }

    const next = filterLeafSection(section)
    if (next) filteredSections.push(next)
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
