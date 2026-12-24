import type { CordisXSessionSummary } from 'cordisx/contracts'
import { type MeshNodeCatalog, parseMeshProviderId, resolveSessionMeshPeer } from './mesh-peer-meta.js'
import { readNativeSessionMetadata } from './native-session-metadata.js'
import type { ConversationSection, OrganizationState, SessionOrgRecord } from './organization.js'
import { displayTitle } from './prefix.js'
import { resolveSessionRuntime, type RuntimeTarget } from './runtime-targets.js'
import { key, normalizeSessionRef, type Ref } from './session.js'

export const HIDDEN_SUBGROUP_SUFFIX = '::__hidden__'
export const MAX_SECTION_HIDE_RULES = 30
export const MAX_SECTION_HIDE_RULE_PATTERN_LENGTH = 200
export const MAX_SECTION_HIDE_RULE_ID_LENGTH = 80
export const MAX_SECTION_HIDE_RULE_SECTIONS = 128

export type SectionHideRuleTarget = 'device' | 'title' | 'cwd' | 'runtime' | 'provider' | 'model'
export type SectionHideRuleMatch = 'contains' | 'prefix' | 'exact' | 'regex' | 'remote' | 'local'

export type SectionHideRule = {
  readonly id: string
  readonly enabled: boolean
  readonly target: SectionHideRuleTarget
  readonly match: SectionHideRuleMatch
  readonly pattern: string
}

const VALID_TARGETS = new Set<string>(['device', 'title', 'cwd', 'runtime', 'provider', 'model'])
const VALID_MATCHES = new Set<string>(['contains', 'prefix', 'exact', 'regex', 'remote', 'local'])
const DEVICE_ONLY_MATCHES = new Set<string>(['remote', 'local'])

export function hiddenSubgroupSectionId(sectionId: string): string {
  return `${sectionId}${HIDDEN_SUBGROUP_SUFFIX}`
}

export function isHiddenSubgroupSectionId(sectionId: string): boolean {
  return sectionId.endsWith(HIDDEN_SUBGROUP_SUFFIX) && sectionId.length > HIDDEN_SUBGROUP_SUFFIX.length
}

export function parentSectionIdFromHiddenSubgroup(sectionId: string): string | undefined {
  if (!isHiddenSubgroupSectionId(sectionId)) return undefined
  return sectionId.slice(0, -HIDDEN_SUBGROUP_SUFFIX.length)
}

export function isDevicePresenceMatch(match: SectionHideRuleMatch): boolean {
  return match === 'remote' || match === 'local'
}

export function createSectionHideRuleId(): string {
  try {
    return crypto.randomUUID()
  } catch {
    return `hrule-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  }
}

export function validateSectionHideRule(
  rule: Pick<SectionHideRule, 'target' | 'match' | 'pattern'>,
): { readonly valid: boolean; readonly reason?: 'empty' | 'too-long' | 'invalid-regex' | 'invalid-match' } {
  if (!VALID_TARGETS.has(rule.target) || !VALID_MATCHES.has(rule.match)) {
    return { valid: false, reason: 'invalid-match' }
  }
  if (DEVICE_ONLY_MATCHES.has(rule.match)) {
    return rule.target === 'device' ? { valid: true } : { valid: false, reason: 'invalid-match' }
  }
  const trimmed = rule.pattern.trim()
  if (!trimmed) return { valid: false, reason: 'empty' }
  if (trimmed.length > MAX_SECTION_HIDE_RULE_PATTERN_LENGTH) return { valid: false, reason: 'too-long' }
  if (rule.match === 'regex') {
    try {
      new RegExp(trimmed, 'iu')
    } catch {
      return { valid: false, reason: 'invalid-regex' }
    }
  }
  return { valid: true }
}

export function normalizeSectionHideRule(raw: unknown): SectionHideRule | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  if (typeof record.id !== 'string' || !record.id.trim()) return undefined
  if (typeof record.enabled !== 'boolean') return undefined
  if (typeof record.target !== 'string' || !VALID_TARGETS.has(record.target)) return undefined
  if (typeof record.match !== 'string' || !VALID_MATCHES.has(record.match)) return undefined
  const target = record.target as SectionHideRuleTarget
  const match = record.match as SectionHideRuleMatch
  if (DEVICE_ONLY_MATCHES.has(match) && target !== 'device') return undefined
  const pattern = typeof record.pattern === 'string'
    ? (DEVICE_ONLY_MATCHES.has(match) ? '' : record.pattern.trim().slice(0, MAX_SECTION_HIDE_RULE_PATTERN_LENGTH))
    : ''
  if (!DEVICE_ONLY_MATCHES.has(match) && !pattern) return undefined
  return {
    id: record.id.trim().slice(0, MAX_SECTION_HIDE_RULE_ID_LENGTH),
    enabled: record.enabled,
    target,
    match,
    pattern,
  }
}

export function normalizeSectionHideRules(raw: unknown): readonly SectionHideRule[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: SectionHideRule[] = []
  for (const item of raw) {
    const rule = normalizeSectionHideRule(item)
    if (!rule || seen.has(rule.id)) continue
    seen.add(rule.id)
    out.push(rule)
    if (out.length >= MAX_SECTION_HIDE_RULES) break
  }
  return out
}

export function normalizeSectionHideRulesMap(raw: unknown): Record<string, readonly SectionHideRule[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, readonly SectionHideRule[]> = {}
  let count = 0
  for (const [sectionId, list] of Object.entries(raw as Record<string, unknown>)) {
    const cleanId = sectionId.trim()
    if (!cleanId || cleanId.length > 512) continue
    const rules = normalizeSectionHideRules(list)
    if (rules.length === 0) continue
    out[cleanId] = rules
    count += 1
    if (count >= MAX_SECTION_HIDE_RULE_SECTIONS) break
  }
  return out
}

function matchesPattern(match: SectionHideRuleMatch, pattern: string, candidate: string): boolean {
  const cleanPattern = pattern.trim()
  if (!cleanPattern || cleanPattern.length > MAX_SECTION_HIDE_RULE_PATTERN_LENGTH) return false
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

export function matchesSectionHideRule(
  rule: SectionHideRule,
  session: CordisXSessionSummary,
  org: OrganizationState,
  runtimeTargets: readonly RuntimeTarget[],
  meshCatalog?: MeshNodeCatalog,
): boolean {
  if (!rule.enabled) return false
  if (!validateSectionHideRule(rule).valid) return false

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

export function getSectionHideRules(org: OrganizationState, sectionId: string): readonly SectionHideRule[] {
  return org.sectionHideRules?.[sectionId] ?? []
}

export function doesSectionRuleMatchSession(input: {
  readonly org: OrganizationState
  readonly sectionId: string
  readonly session: CordisXSessionSummary
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly meshCatalog?: MeshNodeCatalog
}): boolean {
  const rules = getSectionHideRules(input.org, input.sectionId)
  if (rules.length === 0) return false
  return rules.some(rule =>
    matchesSectionHideRule(rule, input.session, input.org, input.runtimeTargets, input.meshCatalog)
  )
}

export function collectRuleMatchedSessionKeys(input: {
  readonly org: OrganizationState
  readonly sectionId: string
  readonly sessions: readonly CordisXSessionSummary[]
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly meshCatalog?: MeshNodeCatalog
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
  readonly session: CordisXSessionSummary
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly meshCatalog?: MeshNodeCatalog
}): { readonly hidden: boolean; readonly reason?: 'manual' | 'rule'; readonly matchedByRule: boolean } {
  const matchedByRule = doesSectionRuleMatchSession(input)
  const flag = input.org.sessions[key(input.session.ref)]?.hidden
  if (flag === true) return { hidden: true, reason: 'manual', matchedByRule }
  if (flag === false) return { hidden: false, matchedByRule }
  if (matchedByRule) return { hidden: true, reason: 'rule', matchedByRule: true }
  return { hidden: false, matchedByRule: false }
}

/**
 * Split each leaf section's items into visible `items` and fixed-subgroup `hiddenItems`
 * using manual `hidden` flags and per-section `sectionHideRules`. Never drops a section
 * that still contains hidden items.
 */
export function applySectionHidingToSections(input: {
  readonly sections: readonly ConversationSection[]
  readonly org: OrganizationState
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly meshCatalog?: MeshNodeCatalog
}): readonly ConversationSection[] {
  const { sections, org, runtimeTargets, meshCatalog } = input
  const hasAnyManualHidden = Object.values(org.sessions).some(entry => entry.hidden === true)
  const hasAnyRules = Boolean(org.sectionHideRules && Object.keys(org.sectionHideRules).length > 0)
  if (!hasAnyManualHidden && !hasAnyRules) return sections

  const splitLeaf = (section: ConversationSection): ConversationSection => {
    const visibleItems: CordisXSessionSummary[] = []
    const hiddenItems: CordisXSessionSummary[] = []
    for (const session of section.items) {
      const verdict = isSessionHiddenInSection({
        org,
        sectionId: section.id,
        session,
        runtimeTargets,
        meshCatalog,
      })
      if (verdict.hidden) hiddenItems.push(session)
      else visibleItems.push(session)
    }
    if (hiddenItems.length === 0) return section
    return {
      ...section,
      items: visibleItems,
      hiddenItems,
    }
  }

  return sections.map(section => {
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

export function setSectionHideRules(
  state: OrganizationState,
  sectionId: string,
  rules: readonly SectionHideRule[],
): OrganizationState {
  const cleanId = sectionId.trim()
  if (!cleanId) return state
  const normalized = normalizeSectionHideRules(rules)
  const currentMap = state.sectionHideRules ?? {}
  if (normalized.length === 0) {
    if (!(cleanId in currentMap)) return state
    const nextMap = { ...currentMap }
    delete nextMap[cleanId]
    if (Object.keys(nextMap).length === 0) {
      const { sectionHideRules: _removed, ...rest } = state
      return rest
    }
    return { ...state, sectionHideRules: nextMap }
  }
  return {
    ...state,
    sectionHideRules: {
      ...currentMap,
      [cleanId]: normalized,
    },
  }
}
