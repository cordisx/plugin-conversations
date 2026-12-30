import type { CordisXSessionSummary } from 'cordisx/contracts'
import { type MeshNodeCatalog, parseMeshProviderId, resolveSessionMeshPeer } from './mesh-peer-meta.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import type { ConversationSection, OrganizationState, SessionOrgRecord } from './organization.js'
import { displayTitle } from './prefix.js'
import { resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import { resolveSessionIndicatorTone } from './session-status.js'
import { key, normalizeSessionRef, type Ref } from './session.js'
import type { SidebarDisplayRulesConfig } from './sidebar-display-rules.js'

export const GLOBAL_RULES_SCOPE = '__global__'
export const HIDDEN_SUBGROUP_SUFFIX = '::__hidden__'
export const MAX_SIDEBAR_RULES = 100
export const MAX_SIDEBAR_RULE_PATTERN_LENGTH = 200
export const MAX_SIDEBAR_RULE_ID_LENGTH = 80
export const MAX_SIDEBAR_RULE_SCOPE_LENGTH = 512
export const ACTIVITY_RULE_MATCHES = ['within_days', 'older_than_days'] as const
export const MAX_ACTIVITY_RULE_DAYS = 3650
const DAY_MS = 86_400_000

export type SidebarRuleMode = 'blacklist' | 'whitelist'
export type SidebarRuleTarget = 'group' | 'device' | 'title' | 'cwd' | 'runtime' | 'provider' | 'model' | 'activity'
export type ActivityRuleMatch = (typeof ACTIVITY_RULE_MATCHES)[number]
export type SidebarRuleMatch = 'contains' | 'prefix' | 'exact' | 'regex' | 'remote' | 'local' | ActivityRuleMatch
export type SidebarRuleAction = 'subgroup' | 'hide' | 'only'

export type SidebarRule = {
  readonly id: string
  readonly enabled: boolean
  readonly scope: string
  readonly target: SidebarRuleTarget
  readonly match: SidebarRuleMatch
  readonly pattern: string
  readonly action: SidebarRuleAction
}

export type SidebarRulesState = {
  readonly mode: SidebarRuleMode
  readonly rules: readonly SidebarRule[]
}

const VALID_MODES = new Set<string>(['blacklist', 'whitelist'])
const VALID_TARGETS = new Set<string>(['group', 'device', 'title', 'cwd', 'runtime', 'provider', 'model', 'activity'])
const VALID_MATCHES = new Set<string>([
  'contains',
  'prefix',
  'exact',
  'regex',
  'remote',
  'local',
  ...ACTIVITY_RULE_MATCHES,
])
const VALID_ACTIONS = new Set<string>(['subgroup', 'hide', 'only'])
const DEVICE_ONLY_MATCHES = new Set<string>(['remote', 'local'])
const ACTIVITY_ONLY_MATCHES = new Set<string>(ACTIVITY_RULE_MATCHES)
const NON_HIDEABLE_SECTION_KINDS = new Set<string>(['pinned', 'project-root', 'ungrouped', 'untagged'])
const NON_HIDEABLE_SECTION_IDS = new Set<string>([
  '__pinned__',
  '__projects_root__',
  'custom:',
  'tag:',
  'project:',
  'runtime:',
])
const NON_HIDEABLE_GROUP_NAMES = new Set<string>([
  '置顶',
  'pinned',
  '__pinned__',
  '项目',
  'project',
  '__projects_root__',
  '最近',
  'recent',
  '未分组',
  'no group',
  'custom:',
  '无标签',
  'untagged',
  'tag:',
  '其他项目',
  'other project',
  'project:',
  '其他运行时',
  'other runtime',
  'runtime:',
  '其他模型',
  'other model',
  '已隐藏',
  'hidden',
])

export function emptySidebarRulesState(): SidebarRulesState {
  return { mode: 'blacklist', rules: [] }
}

export function hiddenSubgroupSectionId(sectionId: string): string {
  return `${sectionId}${HIDDEN_SUBGROUP_SUFFIX}`
}

export function isHiddenSubgroupSectionId(sectionId: string): boolean {
  return sectionId.endsWith(HIDDEN_SUBGROUP_SUFFIX) && sectionId.length > HIDDEN_SUBGROUP_SUFFIX.length
}

export function isNonHideableSection(section: Pick<ConversationSection, 'id' | 'kind'>): boolean {
  return NON_HIDEABLE_SECTION_KINDS.has(section.kind)
    || NON_HIDEABLE_SECTION_IDS.has(section.id)
    || isHiddenSubgroupSectionId(section.id)
}

export function isNonHideableGroupName(name: string): boolean {
  const trimmed = name.trim()
  if (!trimmed) return false
  return isHiddenSubgroupSectionId(trimmed) || NON_HIDEABLE_GROUP_NAMES.has(trimmed.toLowerCase())
}

export function parentSectionIdFromHiddenSubgroup(sectionId: string): string | undefined {
  if (!isHiddenSubgroupSectionId(sectionId)) return undefined
  return sectionId.slice(0, -HIDDEN_SUBGROUP_SUFFIX.length)
}

export function isDevicePresenceMatch(match: SidebarRuleMatch): boolean {
  return match === 'remote' || match === 'local'
}

export function isActivityRuleMatch(match: SidebarRuleMatch): match is ActivityRuleMatch {
  return ACTIVITY_ONLY_MATCHES.has(match)
}

export function parseActivityRuleDays(pattern: string): number | undefined {
  const trimmed = pattern.trim()
  if (!/^[1-9]\d*$/u.test(trimmed)) return undefined
  const days = Number(trimmed)
  if (!Number.isSafeInteger(days) || days < 1 || days > MAX_ACTIVITY_RULE_DAYS) return undefined
  return days
}

function parseTimestampMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return 0
  const trimmed = value.trim()
  if (!trimmed) return 0
  const parsed = Date.parse(trimmed)
  return Number.isFinite(parsed) ? parsed : 0
}

export function isSessionRunningOrWaiting(session: CordisXSessionSummary): boolean {
  const tone = resolveSessionIndicatorTone(session)
  return tone === 'running' || tone === 'waiting'
}

export function matchesSessionActivityRecency(
  session: CordisXSessionSummary,
  match: ActivityRuleMatch,
  days: number,
  nowMs: number = Date.now(),
): boolean {
  const running = isSessionRunningOrWaiting(session)
  const lastActivityMs = Math.max(parseTimestampMs(session.updatedAt), parseTimestampMs(session.createdAt))
  const windowMs = days * DAY_MS
  if (match === 'within_days') {
    return running || (lastActivityMs > 0 && nowMs - lastActivityMs <= windowMs)
  }
  if (running) return false
  return lastActivityMs <= 0 || nowMs - lastActivityMs > windowMs
}

export function createSidebarRuleId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `srule-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  }
}

export function validateSidebarRule(
  rule: Pick<SidebarRule, 'scope' | 'target' | 'match' | 'pattern' | 'action'>,
): {
  readonly valid: boolean
  readonly reason?:
    | 'empty'
    | 'too-long'
    | 'invalid-regex'
    | 'invalid-match'
    | 'invalid-days'
    | 'invalid-target'
    | 'invalid-action'
    | 'protected-group'
} {
  if (!VALID_TARGETS.has(rule.target)) return { valid: false, reason: 'invalid-target' }
  if (!VALID_MATCHES.has(rule.match)) return { valid: false, reason: 'invalid-match' }
  if (!VALID_ACTIONS.has(rule.action)) return { valid: false, reason: 'invalid-action' }
  const cleanScope = rule.scope.trim()
  if (!cleanScope) return { valid: false, reason: 'invalid-target' }
  if (isHiddenSubgroupSectionId(cleanScope)) return { valid: false, reason: 'protected-group' }
  if (rule.target === 'group') {
    if (cleanScope !== GLOBAL_RULES_SCOPE) return { valid: false, reason: 'invalid-target' }
    if (rule.action === 'subgroup') return { valid: false, reason: 'invalid-action' }
    if (rule.match === 'exact' && isNonHideableGroupName(rule.pattern)) {
      return { valid: false, reason: 'protected-group' }
    }
  }
  if (rule.target === 'activity') {
    if (!isActivityRuleMatch(rule.match)) return { valid: false, reason: 'invalid-match' }
    if (!rule.pattern.trim()) return { valid: false, reason: 'empty' }
    if (parseActivityRuleDays(rule.pattern) === undefined) return { valid: false, reason: 'invalid-days' }
    return { valid: true }
  }
  if (ACTIVITY_ONLY_MATCHES.has(rule.match)) {
    return { valid: false, reason: 'invalid-match' }
  }
  if (DEVICE_ONLY_MATCHES.has(rule.match)) {
    return rule.target === 'device' ? { valid: true } : { valid: false, reason: 'invalid-match' }
  }
  const trimmed = rule.pattern.trim()
  if (!trimmed) return { valid: false, reason: 'empty' }
  if (trimmed.length > MAX_SIDEBAR_RULE_PATTERN_LENGTH) return { valid: false, reason: 'too-long' }
  if (rule.match === 'regex') {
    try {
      new RegExp(trimmed, 'iu')
    } catch {
      return { valid: false, reason: 'invalid-regex' }
    }
  }
  return { valid: true }
}

export function normalizeSidebarRule(raw: unknown): SidebarRule | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  if (typeof record.id !== 'string' || !record.id.trim()) return undefined
  if (typeof record.enabled !== 'boolean') return undefined
  if (typeof record.scope !== 'string' || !record.scope.trim()) return undefined
  if (typeof record.target !== 'string' || !VALID_TARGETS.has(record.target)) return undefined
  if (typeof record.match !== 'string' || !VALID_MATCHES.has(record.match)) return undefined
  const scope = record.scope.trim().slice(0, MAX_SIDEBAR_RULE_SCOPE_LENGTH)
  const target = record.target as SidebarRuleTarget
  const match = record.match as SidebarRuleMatch
  const rawAction = typeof record.action === 'string' && VALID_ACTIONS.has(record.action)
    ? (record.action as SidebarRuleAction)
    : (target === 'group' ? 'hide' : 'subgroup')
  if (isHiddenSubgroupSectionId(scope)) return undefined
  if (target === 'group' && (scope !== GLOBAL_RULES_SCOPE || rawAction === 'subgroup')) return undefined
  if (target === 'activity') {
    if (!isActivityRuleMatch(match)) return undefined
    const days = parseActivityRuleDays(typeof record.pattern === 'string' ? record.pattern : '')
    if (days === undefined) return undefined
    return {
      id: record.id.trim().slice(0, MAX_SIDEBAR_RULE_ID_LENGTH),
      enabled: record.enabled,
      scope,
      target,
      match,
      pattern: String(days),
      action: rawAction,
    }
  }
  if (ACTIVITY_ONLY_MATCHES.has(match)) return undefined
  if (DEVICE_ONLY_MATCHES.has(match) && target !== 'device') return undefined
  const pattern = typeof record.pattern === 'string'
    ? (DEVICE_ONLY_MATCHES.has(match) ? '' : record.pattern.trim().slice(0, MAX_SIDEBAR_RULE_PATTERN_LENGTH))
    : ''
  if (!DEVICE_ONLY_MATCHES.has(match) && !pattern) return undefined
  if (target === 'group' && match === 'exact' && isNonHideableGroupName(pattern)) return undefined
  return {
    id: record.id.trim().slice(0, MAX_SIDEBAR_RULE_ID_LENGTH),
    enabled: record.enabled,
    scope,
    target,
    match,
    pattern,
    action: rawAction,
  }
}

export function normalizeSidebarRulesState(
  rawSidebarRules: unknown,
  legacySectionHideRules?: unknown,
): SidebarRulesState {
  let mode: SidebarRuleMode = 'blacklist'
  const rules: SidebarRule[] = []
  const seen = new Set<string>()

  const pushRule = (candidate: SidebarRule | undefined) => {
    if (!candidate || seen.has(candidate.id) || rules.length >= MAX_SIDEBAR_RULES) return
    seen.add(candidate.id)
    rules.push(candidate)
  }

  if (rawSidebarRules && typeof rawSidebarRules === 'object' && !Array.isArray(rawSidebarRules)) {
    const rec = rawSidebarRules as Record<string, unknown>
    if (typeof rec.mode === 'string' && VALID_MODES.has(rec.mode)) {
      mode = rec.mode as SidebarRuleMode
    }
    if (Array.isArray(rec.rules)) {
      for (const item of rec.rules) {
        pushRule(normalizeSidebarRule(item))
      }
    }
  }

  if (legacySectionHideRules && typeof legacySectionHideRules === 'object' && !Array.isArray(legacySectionHideRules)) {
    for (const [sectionId, list] of Object.entries(legacySectionHideRules as Record<string, unknown>)) {
      const cleanScope = sectionId.trim()
      if (!cleanScope || !Array.isArray(list)) continue
      for (const item of list) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue
        const rec = item as Record<string, unknown>
        pushRule(
          normalizeSidebarRule({
            ...rec,
            scope: cleanScope,
            action: 'subgroup',
          }),
        )
      }
    }
  }

  return { mode, rules }
}

function ruleSignature(rule: Pick<SidebarRule, 'scope' | 'target' | 'match' | 'pattern' | 'action'>): string {
  return `${rule.scope}\0${rule.target}\0${rule.match}\0${rule.action}\0${rule.pattern.trim().toLowerCase()}`
}

/**
 * Migrate legacy localStorage display rules into the unified server-backed `sidebarRules`.
 * Preserves existing server rules and deduplicates identical global entries.
 */
export function migrateLegacyDisplayRules(
  org: OrganizationState,
  legacy: SidebarDisplayRulesConfig,
): { readonly nextOrg: OrganizationState; readonly migrated: boolean } {
  if (!legacy.rules || legacy.rules.length === 0) {
    return { nextOrg: org, migrated: false }
  }
  const current = getSidebarRulesState(org)
  const hasExistingGlobalFilter = current.rules.some(
    r => r.scope === GLOBAL_RULES_SCOPE && (r.action === 'hide' || r.action === 'only'),
  )
  const nextMode: SidebarRuleMode = hasExistingGlobalFilter ? current.mode : legacy.mode
  const seenIds = new Set(current.rules.map(r => r.id))
  const seenSigs = new Set(current.rules.map(ruleSignature))
  const additions: SidebarRule[] = []

  for (const oldRule of legacy.rules) {
    const action: SidebarRuleAction = nextMode === 'whitelist' ? 'only' : 'hide'
    const normalized = normalizeSidebarRule({
      id: oldRule.id,
      enabled: oldRule.enabled,
      scope: GLOBAL_RULES_SCOPE,
      target: oldRule.target,
      match: oldRule.match,
      pattern: oldRule.pattern,
      action,
    })
    if (!normalized) continue
    const sig = ruleSignature(normalized)
    if (seenSigs.has(sig)) continue
    let id = normalized.id
    if (seenIds.has(id)) id = createSidebarRuleId()
    seenIds.add(id)
    seenSigs.add(sig)
    additions.push({ ...normalized, id })
    if (current.rules.length + additions.length >= MAX_SIDEBAR_RULES) break
  }

  if (additions.length === 0 && nextMode === current.mode) {
    return { nextOrg: org, migrated: false }
  }
  return {
    nextOrg: setSidebarRulesState(org, {
      mode: nextMode,
      rules: [...current.rules, ...additions],
    }),
    migrated: true,
  }
}

export function getSidebarRulesState(org: OrganizationState): SidebarRulesState {
  return org.sidebarRules ?? emptySidebarRulesState()
}

export function getRulesForScope(org: OrganizationState, scope: string): readonly SidebarRule[] {
  const cleanScope = scope.trim() || GLOBAL_RULES_SCOPE
  return getSidebarRulesState(org).rules.filter(r => r.scope === cleanScope)
}

export function setSidebarRulesState(org: OrganizationState, next: SidebarRulesState): OrganizationState {
  const normalized = normalizeSidebarRulesState(next)
  if (normalized.rules.length === 0 && normalized.mode === 'blacklist') {
    if (!org.sidebarRules) return org
    const { sidebarRules: _removed, ...rest } = org
    return rest
  }
  return {
    ...org,
    sidebarRules: normalized,
  }
}

export function setSidebarRulesMode(org: OrganizationState, mode: SidebarRuleMode): OrganizationState {
  const current = getSidebarRulesState(org)
  if (current.mode === mode) return org
  const nextFilterAction: SidebarRuleAction = mode === 'whitelist' ? 'only' : 'hide'
  const rules = current.rules.map(rule => {
    if (
      rule.scope === GLOBAL_RULES_SCOPE && rule.target !== 'activity'
      && (rule.action === 'hide' || rule.action === 'only')
    ) {
      return { ...rule, action: nextFilterAction }
    }
    return rule
  })
  return setSidebarRulesState(org, { mode, rules })
}

export function setRulesForScope(
  org: OrganizationState,
  scope: string,
  scopedRules: readonly SidebarRule[],
): OrganizationState {
  const cleanScope = scope.trim() || GLOBAL_RULES_SCOPE
  const current = getSidebarRulesState(org)
  const kept = current.rules.filter(r => r.scope !== cleanScope)
  const nextRules = normalizeSidebarRulesState({
    mode: current.mode,
    rules: [...kept, ...scopedRules.map(r => ({ ...r, scope: cleanScope }))],
  }).rules
  return setSidebarRulesState(org, { mode: current.mode, rules: nextRules })
}

export function toggleGroupRuleInOrg(org: OrganizationState, groupLabel: string): OrganizationState {
  const clean = groupLabel.trim().slice(0, MAX_SIDEBAR_RULE_PATTERN_LENGTH)
  if (!clean || isNonHideableGroupName(clean)) return org
  const current = getSidebarRulesState(org)
  const action: SidebarRuleAction = current.mode === 'whitelist' ? 'only' : 'hide'
  const lower = clean.toLowerCase()
  const idx = current.rules.findIndex(
    rule =>
      rule.scope === GLOBAL_RULES_SCOPE
      && rule.target === 'group'
      && rule.match === 'exact'
      && rule.pattern.trim().toLowerCase() === lower,
  )
  if (idx >= 0) {
    if (current.mode === 'whitelist') {
      return setSidebarRulesState(org, {
        mode: current.mode,
        rules: current.rules.filter((_, i) => i !== idx),
      })
    }
    return setSidebarRulesState(org, {
      mode: current.mode,
      rules: current.rules.map((rule, i) => (i === idx ? { ...rule, enabled: true, action } : rule)),
    })
  }
  const nextRule: SidebarRule = {
    id: createSidebarRuleId(),
    enabled: true,
    scope: GLOBAL_RULES_SCOPE,
    target: 'group',
    match: 'exact',
    pattern: clean,
    action,
  }
  return setSidebarRulesState(org, {
    mode: current.mode,
    rules: [...current.rules.slice(0, MAX_SIDEBAR_RULES - 1), nextRule],
  })
}

export function isGroupWhitelistedInOrg(org: OrganizationState, groupLabel: string): boolean {
  const current = getSidebarRulesState(org)
  if (current.mode !== 'whitelist') return false
  const lower = groupLabel.trim().toLowerCase()
  if (!lower) return false
  return current.rules.some(
    rule =>
      rule.enabled
      && rule.scope === GLOBAL_RULES_SCOPE
      && rule.target === 'group'
      && rule.match === 'exact'
      && rule.pattern.trim().toLowerCase() === lower,
  )
}

function matchesPattern(match: SidebarRuleMatch, pattern: string, candidate: string): boolean {
  const cleanPattern = pattern.trim()
  if (!cleanPattern || cleanPattern.length > MAX_SIDEBAR_RULE_PATTERN_LENGTH) return false
  const haystack = candidate.trim()
  if (!haystack) return false
  if (match === 'regex') {
    try {
      return new RegExp(cleanPattern, 'iu').test(haystack)
    } catch {
      return false
    }
  }
  const left = haystack.toLowerCase()
  const right = cleanPattern.toLowerCase()
  if (match === 'exact') return left === right
  if (match === 'prefix') return left.startsWith(right)
  return left.includes(right)
}

function isRemoteSession(session: CordisXSessionSummary, meshCatalog?: MeshNodeCatalog): boolean {
  const providerId = session.ref.providerId || session.model?.providerId
  if (parseMeshProviderId(providerId)) return true
  if (meshCatalog) return Boolean(resolveSessionMeshPeer(session, meshCatalog))
  const record = session as unknown as Record<string, unknown>
  return typeof record.meshNodeId === 'string' && record.meshNodeId.trim().length > 0
}

function deviceCandidates(session: CordisXSessionSummary, meshCatalog?: MeshNodeCatalog): readonly string[] {
  const providerId = session.ref.providerId || session.model?.providerId
  const parsed = parseMeshProviderId(providerId)
  const peer = meshCatalog ? resolveSessionMeshPeer(session, meshCatalog) : undefined
  if (peer || parsed) {
    return [...new Set([peer?.nodeId, peer?.displayName, parsed?.nodeId])]
      .filter((v): v is string => Boolean(v && v.trim()))
  }
  const record = session as unknown as Record<string, unknown>
  if (typeof record.meshNodeId === 'string' && record.meshNodeId.trim()) {
    return [record.meshNodeId.trim()]
  }
  return ['local']
}

export function matchesSidebarRuleSession(
  rule: SidebarRule,
  session: CordisXSessionSummary,
  org: OrganizationState,
  runtimeTargets: readonly RuntimeTarget[],
  meshCatalog?: MeshNodeCatalog,
  nowMs: number = Date.now(),
): boolean {
  if (!rule.enabled || rule.target === 'group') return false
  if (!validateSidebarRule(rule).valid) return false

  if (rule.target === 'activity') {
    if (!isActivityRuleMatch(rule.match)) return false
    const days = parseActivityRuleDays(rule.pattern)
    if (days === undefined) return false
    return matchesSessionActivityRecency(session, rule.match, days, nowMs)
  }

  if (rule.target === 'device') {
    const remote = isRemoteSession(session, meshCatalog)
    if (rule.match === 'remote') return remote
    if (rule.match === 'local') return !remote
    return deviceCandidates(session, meshCatalog).some(c => matchesPattern(rule.match, rule.pattern, c))
  }

  let candidates: readonly string[]
  if (rule.target === 'title') {
    const customTitle = org.sessions[key(session.ref)]?.customTitle
    const nativeTitle = displayTitle(session.title, session.ref.remoteSessionId)
    candidates = [customTitle, nativeTitle].filter((v): v is string => Boolean(v && v.trim()))
  } else if (rule.target === 'cwd') {
    candidates = session.cwd?.trim() ? [session.cwd.trim()] : []
  } else if (rule.target === 'runtime') {
    const resolved = resolveSessionRuntime(runtimeTargets, session)
    const native = readNativeSessionMetadata(session)
    candidates = [...new Set([resolved?.runtimeId, resolved?.runtimeLabel, native.runtimeId, native.runtimeLabel])]
      .filter((v): v is string => Boolean(v && v.trim()))
  } else if (rule.target === 'provider') {
    candidates = [...new Set([session.ref.providerId, session.model.providerId, session.hostId])]
      .filter((v): v is string => Boolean(v && v.trim()))
  } else {
    candidates = session.model.modelId?.trim() ? [session.model.modelId.trim()] : []
  }

  return candidates.some(candidate => matchesPattern(rule.match, rule.pattern, candidate))
}

function isPinnedSectionRef(sectionId: string, sectionKind?: ConversationSection['kind']): boolean {
  return sectionKind === 'pinned' || sectionId === '__pinned__'
}

export function doesSectionRuleMatchSession(input: {
  readonly org: OrganizationState
  readonly sectionId: string
  readonly sectionKind?: ConversationSection['kind']
  readonly session: CordisXSessionSummary
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly meshCatalog?: MeshNodeCatalog
  readonly nowMs?: number
}): boolean {
  const { rules } = getSidebarRulesState(input.org)
  if (rules.length === 0) return false
  const nowMs = input.nowMs ?? Date.now()
  const pinnedSection = isPinnedSectionRef(input.sectionId, input.sectionKind)
  return rules.some(rule => {
    if (!rule.enabled || rule.action !== 'subgroup') return false
    if (rule.scope !== GLOBAL_RULES_SCOPE && rule.scope !== input.sectionId) return false
    if (pinnedSection && rule.scope === GLOBAL_RULES_SCOPE && rule.target === 'activity') return false
    return matchesSidebarRuleSession(rule, input.session, input.org, input.runtimeTargets, input.meshCatalog, nowMs)
  })
}

export function collectRuleMatchedSessionKeys(input: {
  readonly org: OrganizationState
  readonly sectionId: string
  readonly sectionKind?: ConversationSection['kind']
  readonly sessions: readonly CordisXSessionSummary[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly meshCatalog?: MeshNodeCatalog
  readonly nowMs?: number
}): ReadonlySet<string> {
  const matched = new Set<string>()
  for (const session of input.sessions) {
    if (doesSectionRuleMatchSession({ ...input, session })) matched.add(key(session.ref))
  }
  return matched
}

export function isSessionHiddenInSection(input: {
  readonly org: OrganizationState
  readonly sectionId: string
  readonly sectionKind?: ConversationSection['kind']
  readonly session: CordisXSessionSummary
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly meshCatalog?: MeshNodeCatalog
  readonly nowMs?: number
}): { readonly hidden: boolean; readonly reason?: 'manual' | 'rule'; readonly matchedByRule: boolean } {
  const matchedByRule = doesSectionRuleMatchSession(input)
  const flag = input.org.sessions[key(input.session.ref)]?.hidden
  if (flag === true) return { hidden: true, reason: 'manual', matchedByRule }
  if (flag === false) return { hidden: false, matchedByRule }
  if (matchedByRule) return { hidden: true, reason: 'rule', matchedByRule: true }
  return { hidden: false, matchedByRule: false }
}

function countSectionSessions(section: ConversationSection): number {
  const childCount = section.children?.reduce((sum, child) => sum + child.items.length, 0) ?? 0
  return section.items.length + childCount
}

export type UnifiedSidebarRulesResult = {
  readonly sections: readonly ConversationSection[]
  readonly mode: SidebarRuleMode
  readonly activeFilterRuleCount: number
  readonly hiddenGroupCount: number
  readonly hiddenSessionCount: number
  readonly totalHiddenCount: number
}

/**
 * Single unified evaluation pipeline:
 * 1) Apply global & scoped filter rules (`hide` / `only`, skipped when `bypass === true`).
 * 2) Split surviving sections into visible `items` and fixed-subgroup `hiddenItems` (`subgroup` rules + manual flags).
 */
export function applyUnifiedSidebarRules(input: {
  readonly sections: readonly ConversationSection[]
  readonly org: OrganizationState
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly meshCatalog?: MeshNodeCatalog
  readonly bypass?: boolean
  readonly nowMs?: number
}): UnifiedSidebarRulesResult {
  const { sections, org, runtimeTargets, meshCatalog, bypass = false, nowMs = Date.now() } = input
  const state = getSidebarRulesState(org)
  const enabledValid = state.rules.filter(r => r.enabled && validateSidebarRule(r).valid)
  const filterRules = enabledValid.filter(r => r.action === 'hide' || r.action === 'only')

  const effectiveAction = (rule: SidebarRule): 'hide' | 'only' => {
    if (rule.action === 'only') return 'only'
    if (rule.scope === GLOBAL_RULES_SCOPE && rule.target !== 'activity' && state.mode === 'whitelist') {
      return 'only'
    }
    return 'hide'
  }

  let afterFilter: readonly ConversationSection[] = sections
  let hiddenGroupCount = 0
  let hiddenSessionCount = 0

  if (!bypass && filterRules.length > 0) {
    const groupOnlyRules = filterRules.filter(
      r => r.scope === GLOBAL_RULES_SCOPE && r.target === 'group' && effectiveAction(r) === 'only',
    )
    const groupHideRules = filterRules.filter(
      r => r.scope === GLOBAL_RULES_SCOPE && r.target === 'group' && effectiveAction(r) === 'hide',
    )
    const globalSessionOnlyRules = filterRules.filter(
      r =>
        r.scope === GLOBAL_RULES_SCOPE && r.target !== 'group' && r.target !== 'activity'
        && effectiveAction(r) === 'only',
    )
    const globalActivityOnlyRules = filterRules.filter(
      r => r.scope === GLOBAL_RULES_SCOPE && r.target === 'activity' && effectiveAction(r) === 'only',
    )
    const globalSessionHideRules = filterRules.filter(
      r =>
        r.scope === GLOBAL_RULES_SCOPE && r.target !== 'group' && r.target !== 'activity'
        && effectiveAction(r) === 'hide',
    )
    const globalActivityHideRules = filterRules.filter(
      r => r.scope === GLOBAL_RULES_SCOPE && r.target === 'activity' && effectiveAction(r) === 'hide',
    )
    const scopedOnlyRulesBySection = new Map<string, SidebarRule[]>()
    const scopedHideRulesBySection = new Map<string, SidebarRule[]>()
    for (const rule of filterRules) {
      if (rule.scope === GLOBAL_RULES_SCOPE || rule.target === 'group') continue
      const targetMap = effectiveAction(rule) === 'only' ? scopedOnlyRulesBySection : scopedHideRulesBySection
      const bucket = targetMap.get(rule.scope) ?? []
      bucket.push(rule)
      targetMap.set(rule.scope, bucket)
    }

    const filterLeaf = (
      section: ConversationSection,
      groupMatchLabel = section.label,
    ): ConversationSection | undefined => {
      const protectedSection = isNonHideableSection(section)
      const pinnedSection = isPinnedSectionRef(section.id, section.kind)
      const allowedGroup = protectedSection
        || groupOnlyRules.length === 0
        || groupOnlyRules.some(r => matchesPattern(r.match, r.pattern, groupMatchLabel))
      const blockedGroup = !protectedSection
        && groupHideRules.some(r => matchesPattern(r.match, r.pattern, groupMatchLabel))
      if (!allowedGroup || blockedGroup) {
        hiddenGroupCount += 1
        hiddenSessionCount += section.items.length
        return undefined
      }
      const sectionOnly = scopedOnlyRulesBySection.get(section.id) ?? []
      const sectionHides = scopedHideRulesBySection.get(section.id) ?? []
      const applicableActivityOnly = pinnedSection ? [] : globalActivityOnlyRules
      const applicableActivityHide = pinnedSection ? [] : globalActivityHideRules
      if (
        globalSessionOnlyRules.length === 0
        && applicableActivityOnly.length === 0
        && globalSessionHideRules.length === 0
        && applicableActivityHide.length === 0
        && sectionOnly.length === 0
        && sectionHides.length === 0
      ) {
        return section
      }
      const surviving = section.items.filter(session => {
        const matchesRule = (r: SidebarRule) =>
          matchesSidebarRuleSession(r, session, org, runtimeTargets, meshCatalog, nowMs)
        const allowedGlobalOther = globalSessionOnlyRules.length === 0 || globalSessionOnlyRules.some(matchesRule)
        if (!allowedGlobalOther) return false
        const allowedGlobalActivity = applicableActivityOnly.length === 0 || applicableActivityOnly.some(matchesRule)
        if (!allowedGlobalActivity) return false
        const allowedScoped = sectionOnly.length === 0 || sectionOnly.some(matchesRule)
        if (!allowedScoped) return false
        if (globalSessionHideRules.some(matchesRule)) return false
        if (applicableActivityHide.some(matchesRule)) return false
        return !sectionHides.some(matchesRule)
      })
      const removedHere = section.items.length - surviving.length
      hiddenSessionCount += removedHere
      if (section.items.length > 0 && surviving.length === 0) return undefined
      return removedHere > 0 ? { ...section, items: surviving } : section
    }

    const nextSections: ConversationSection[] = []
    for (const section of sections) {
      if (section.children && section.children.length > 0) {
        const protectedSection = isNonHideableSection(section)
        if (!protectedSection && groupHideRules.some(r => matchesPattern(r.match, r.pattern, section.label))) {
          hiddenGroupCount += 1 + section.children.length
          hiddenSessionCount += countSectionSessions(section)
          continue
        }
        const rootAllowedDirectly = groupOnlyRules.length > 0
          && groupOnlyRules.some(r => matchesPattern(r.match, r.pattern, section.label))
        const survivingChildren: ConversationSection[] = []
        for (const child of section.children) {
          const nextChild = rootAllowedDirectly ? filterLeaf(child, section.label) : filterLeaf(child)
          if (nextChild) survivingChildren.push(nextChild)
        }
        const filteredLeaf = section.items.length > 0
          ? filterLeaf({ ...section, children: undefined })
          : undefined
        const survivingItems = filteredLeaf ? filteredLeaf.items : []
        if (survivingChildren.length > 0 || survivingItems.length > 0) {
          const { children: _oldChildren, ...sectionRest } = section
          nextSections.push({
            ...sectionRest,
            items: survivingItems,
            ...(survivingChildren.length > 0 ? { children: survivingChildren } : {}),
          })
        }
        continue
      }
      const next = filterLeaf(section)
      if (next) nextSections.push(next)
    }
    afterFilter = nextSections
  }

  const hasAnyManualHidden = Object.values(org.sessions).some(entry => entry.hidden === true)
  const hasAnySubgroupRules = enabledValid.some(r => r.action === 'subgroup')
  let finalSections: readonly ConversationSection[] = afterFilter

  if (hasAnyManualHidden || hasAnySubgroupRules) {
    const splitLeaf = (section: ConversationSection): ConversationSection => {
      const visibleItems: CordisXSessionSummary[] = []
      const hiddenItems: CordisXSessionSummary[] = []
      for (const session of section.items) {
        const verdict = isSessionHiddenInSection({
          org,
          sectionId: section.id,
          sectionKind: section.kind,
          session,
          runtimeTargets,
          meshCatalog,
          nowMs,
        })
        if (verdict.hidden) hiddenItems.push(session)
        else visibleItems.push(session)
      }
      if (hiddenItems.length === 0) return section
      return { ...section, items: visibleItems, hiddenItems }
    }

    finalSections = afterFilter.map(section => {
      const nextChildren = section.children?.map(child => splitLeaf(child))
      const nextLeaf = section.items.length > 0 ? splitLeaf({ ...section, children: undefined }) : section
      if (!nextChildren && nextLeaf === section) return section
      const { children: _oldChildren, hiddenItems: _oldHidden, ...rest } = section
      return {
        ...rest,
        items: nextLeaf.items,
        ...(nextLeaf.hiddenItems && nextLeaf.hiddenItems.length > 0 ? { hiddenItems: nextLeaf.hiddenItems } : {}),
        ...(nextChildren ? { children: nextChildren } : {}),
      }
    })
  }

  const totalHiddenCount = hiddenSessionCount > 0 ? hiddenSessionCount : hiddenGroupCount
  return {
    sections: finalSections,
    mode: state.mode,
    activeFilterRuleCount: filterRules.length,
    hiddenGroupCount,
    hiddenSessionCount,
    totalHiddenCount,
  }
}

export function setSessionHidden(
  state: OrganizationState,
  ref: Ref,
  hidden: boolean | undefined,
): OrganizationState {
  const canonical = key(ref)
  const normalizedRef = normalizeSessionRef(ref)
  const existing: SessionOrgRecord = state.sessions[canonical] ?? { ref: normalizedRef }
  if (hidden === undefined) {
    if (existing.hidden === undefined) return state
    const { hidden: _removed, ...rest } = existing
    return {
      ...state,
      sessions: {
        ...state.sessions,
        [canonical]: { ...rest, ref: normalizedRef },
      },
    }
  }
  if (existing.hidden === hidden) return state
  return {
    ...state,
    sessions: {
      ...state.sessions,
      [canonical]: { ...existing, ref: normalizedRef, hidden },
    },
  }
}

export function hideSession(state: OrganizationState, ref: Ref): OrganizationState {
  return setSessionHidden(state, ref, true)
}

export function unhideSession(
  state: OrganizationState,
  ref: Ref,
  matchedBySectionRule = false,
): OrganizationState {
  return setSessionHidden(state, ref, matchedBySectionRule ? false : undefined)
}

export function unhideAllInSection(
  state: OrganizationState,
  hiddenSessions: readonly CordisXSessionSummary[],
  ruleMatchedKeys: ReadonlySet<string>,
): OrganizationState {
  let next = state
  for (const session of hiddenSessions) {
    const canonical = key(session.ref)
    const matched = ruleMatchedKeys.has(canonical)
    next = setSessionHidden(next, session.ref, matched ? false : undefined)
  }
  return next
}

export function addQuickActivityRuleToState(
  current: SidebarRulesState,
  section: ConversationSection,
  match: 'within_days' | 'older_than_days',
  days: number,
  action: 'only' | 'subgroup',
): SidebarRulesState | undefined {
  if (isNonHideableSection(section)) return undefined
  const pattern = String(days)
  const existing = current.rules.find(
    r =>
      r.scope === section.id
      && r.target === 'activity'
      && r.match === match
      && r.action === action
      && r.pattern.trim() === pattern,
  )
  if (existing) {
    if (existing.enabled) return undefined
    return {
      mode: current.mode,
      rules: current.rules.map(r => (r.id === existing.id ? { ...r, enabled: true } : r)),
    }
  }
  if (current.rules.length >= MAX_SIDEBAR_RULES) return undefined
  return {
    mode: current.mode,
    rules: [
      ...current.rules,
      { id: createSidebarRuleId(), enabled: true, scope: section.id, target: 'activity', match, pattern, action },
    ],
  }
}
