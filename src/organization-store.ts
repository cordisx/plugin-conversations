import type { Context } from '@deepseek-ai/cordis'
import { type ArchivedRecordStatus, type ArchivedSessionRecord } from './archived-sessions.js'
import { parseChannelTaskProjection } from './channel-task.js'
import {
  emptyOrganizationState,
  type GroupMode,
  normalizeCustomTitle,
  normalizeGroupName,
  normalizePinnedProjectKey,
  normalizeTags,
  ORGANIZATION_DOC_ID,
  type OrganizationState,
  type SessionOrgRecord,
  type UserGroup,
} from './organization.js'
import { isHiddenSubgroupSectionId, normalizeSidebarRulesState } from './organization-hidden-rules.js'
import { normalizeSupportedControlActions } from './session-menu-actions.js'
import { key, normalizeSessionRef, type PersistedSessionRef } from './session.js'
import { isValidSideParentLink } from './side-conversation-relations.js'

const MAX_GROUPS = 64
const MAX_CONFLICT_RETRIES = 4

type UnknownBag = Record<string, unknown>

type ParsedSnapshot = {
  readonly state: OrganizationState
  readonly rootExtras: UnknownBag
  readonly groupExtras: Record<string, UnknownBag>
  readonly sessionExtras: Record<string, UnknownBag>
  readonly archivedExtras: Record<string, UnknownBag>
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isGroupMode(value: unknown): value is GroupMode {
  return value === 'custom' || value === 'project' || value === 'model' || value === 'runtime' || value === 'tag'
}

function isArchivedStatus(value: unknown): value is ArchivedRecordStatus {
  return value === 'archived' || value === 'archiving' || value === 'restoring'
}

function isValidRef(value: unknown): value is PersistedSessionRef {
  return isPlainRecord(value)
    && typeof value.providerId === 'string' && value.providerId.length > 0 && value.providerId.length <= 256
    && typeof value.remoteSessionId === 'string' && value.remoteSessionId.length > 0
    && value.remoteSessionId.length <= 512
}

function parseSnapshot(value: unknown): ParsedSnapshot {
  if (!isPlainRecord(value)) throw Error('org.incompatible')
  const knownTop = new Set([
    'groupMode',
    'listCollapsed',
    'defaultCollapsed',
    'groups',
    'pinnedProjects',
    'sessions',
    'archivedSessions',
    'order',
    'sectionOrder',
    'collapsedSections',
    'sidebarRules',
    'sectionHideRules',
  ])
  const rootExtras: UnknownBag = {}
  for (const [k, v] of Object.entries(value)) {
    if (!knownTop.has(k)) rootExtras[k] = structuredClone(v)
  }

  const groupMode: GroupMode = isGroupMode(value.groupMode) ? value.groupMode : 'custom'
  const listCollapsed = typeof value.listCollapsed === 'boolean' ? value.listCollapsed : false
  const defaultCollapsed = value.defaultCollapsed === true

  const groups: UserGroup[] = []
  const groupExtras: Record<string, UnknownBag> = {}
  const seenGroupIds = new Set<string>()
  if (Array.isArray(value.groups)) {
    for (const rawGroup of value.groups) {
      if (!isPlainRecord(rawGroup)) continue
      if (typeof rawGroup.id !== 'string' || !rawGroup.id.trim() || rawGroup.id.length > 128) continue
      const name = typeof rawGroup.name === 'string' ? normalizeGroupName(rawGroup.name) : ''
      if (!name || seenGroupIds.has(rawGroup.id)) continue
      seenGroupIds.add(rawGroup.id)
      const extras: UnknownBag = {}
      for (const [k, v] of Object.entries(rawGroup)) {
        if (k !== 'id' && k !== 'name' && k !== 'collapsed') extras[k] = structuredClone(v)
      }
      if (Object.keys(extras).length > 0) groupExtras[rawGroup.id] = extras
      groups.push({
        id: rawGroup.id,
        name,
        ...(typeof rawGroup.collapsed === 'boolean' ? { collapsed: rawGroup.collapsed } : {}),
      })
      if (groups.length >= MAX_GROUPS) break
    }
  }

  const sessions: Record<string, SessionOrgRecord> = {}
  const sessionExtras: Record<string, UnknownBag> = {}
  if (isPlainRecord(value.sessions)) {
    for (const rawEntry of Object.values(value.sessions)) {
      if (!isPlainRecord(rawEntry) || !isValidRef(rawEntry.ref)) continue
      const ref = normalizeSessionRef(rawEntry.ref)
      const canonical = key(ref)
      const extras: UnknownBag = {}
      for (const [k, v] of Object.entries(rawEntry)) {
        if (
          k !== 'ref'
          && k !== 'groupId'
          && k !== 'unassignedGroup'
          && k !== 'pinned'
          && k !== 'tags'
          && k !== 'customTitle'
          && k !== 'hidden'
          && k !== 'sideParent'
        ) {
          extras[k] = structuredClone(v)
        }
      }
      if (Object.keys(extras).length > 0) sessionExtras[canonical] = extras
      const rawGroupId = typeof rawEntry.groupId === 'string' && seenGroupIds.has(rawEntry.groupId)
        ? rawEntry.groupId
        : null
      const tags = Array.isArray(rawEntry.tags)
        ? normalizeTags(rawEntry.tags.filter((item): item is string => typeof item === 'string'))
        : []
      const customTitle = typeof rawEntry.customTitle === 'string'
        ? normalizeCustomTitle(rawEntry.customTitle)
        : ''
      const sideParent = isValidSideParentLink(rawEntry.sideParent)
        ? {
          parentKey: rawEntry.sideParent.parentKey.trim(),
          linkedAt: rawEntry.sideParent.linkedAt.trim(),
          relation: rawEntry.sideParent.relation,
        }
        : undefined
      sessions[canonical] = {
        ref,
        ...(rawGroupId ? { groupId: rawGroupId } : {}),
        ...(!rawGroupId && rawEntry.unassignedGroup === true ? { unassignedGroup: true } : {}),
        ...(typeof rawEntry.pinned === 'boolean' ? { pinned: rawEntry.pinned } : {}),
        ...(tags.length > 0 ? { tags } : {}),
        ...(customTitle ? { customTitle } : {}),
        ...(typeof rawEntry.hidden === 'boolean' ? { hidden: rawEntry.hidden } : {}),
        ...(sideParent ? { sideParent } : {}),
      }
    }
  }

  const archivedSessions: Record<string, ArchivedSessionRecord> = {}
  const archivedExtras: Record<string, UnknownBag> = {}
  if (isPlainRecord(value.archivedSessions)) {
    const knownArchived = new Set([
      'ref',
      'hostId',
      'model',
      'cwd',
      'title',
      'runtimeId',
      'runtimeLabel',
      'supportedControlActions',
      'channelTask',
      'archivedAt',
      'status',
      'localOnly',
    ])
    for (const rawEntry of Object.values(value.archivedSessions)) {
      if (!isPlainRecord(rawEntry) || !isValidRef(rawEntry.ref)) continue
      if (typeof rawEntry.hostId !== 'string' || !rawEntry.hostId || rawEntry.hostId.length > 256) continue
      if (!isPlainRecord(rawEntry.model)) continue
      if (typeof rawEntry.model.providerId !== 'string' || !rawEntry.model.providerId) continue
      if (typeof rawEntry.model.modelId !== 'string' || !rawEntry.model.modelId) continue
      if (typeof rawEntry.cwd !== 'string' || rawEntry.cwd.length > 4096) continue
      if (typeof rawEntry.archivedAt !== 'string' || !rawEntry.archivedAt || rawEntry.archivedAt.length > 64) continue
      const ref = normalizeSessionRef(rawEntry.ref)
      const canonical = key(ref)
      const extras: UnknownBag = {}
      for (const [k, v] of Object.entries(rawEntry)) {
        if (!knownArchived.has(k) || (k === 'status' && !isArchivedStatus(v))) {
          extras[k] = structuredClone(v)
        }
      }
      if (Object.keys(extras).length > 0) archivedExtras[canonical] = extras
      const supportedControlActions = normalizeSupportedControlActions(rawEntry.supportedControlActions)
      const channelTask = parseChannelTaskProjection(rawEntry.channelTask)
      archivedSessions[canonical] = {
        ref,
        hostId: rawEntry.hostId,
        model: {
          providerId: rawEntry.model.providerId,
          modelId: rawEntry.model.modelId,
        },
        cwd: rawEntry.cwd,
        ...(typeof rawEntry.title === 'string' && rawEntry.title ? { title: rawEntry.title.slice(0, 512) } : {}),
        ...(typeof rawEntry.runtimeId === 'string' && rawEntry.runtimeId
          ? { runtimeId: rawEntry.runtimeId.slice(0, 128) }
          : {}),
        ...(typeof rawEntry.runtimeLabel === 'string' && rawEntry.runtimeLabel
          ? { runtimeLabel: rawEntry.runtimeLabel.slice(0, 128) }
          : {}),
        ...(supportedControlActions !== undefined ? { supportedControlActions } : {}),
        ...(channelTask ? { channelTask } : {}),
        archivedAt: rawEntry.archivedAt,
        ...(isArchivedStatus(rawEntry.status) ? { status: rawEntry.status } : {}),
        ...(rawEntry.localOnly === true ? { localOnly: true as const } : {}),
      }
    }
  }

  const order: Record<string, readonly string[]> = {}
  if (isPlainRecord(value.order)) {
    for (const [bucket, list] of Object.entries(value.order)) {
      if (!Array.isArray(list)) continue
      const seen = new Set<string>()
      const clean: string[] = []
      for (const item of list) {
        if (typeof item === 'string' && item && !seen.has(item)) {
          seen.add(item)
          clean.push(item)
        }
      }
      if (clean.length > 0) order[bucket] = clean
    }
  }

  const sectionOrder: Record<string, readonly string[]> = {}
  if (isPlainRecord(value.sectionOrder)) {
    for (const [modeKey, list] of Object.entries(value.sectionOrder)) {
      if (!isGroupMode(modeKey) || !Array.isArray(list)) continue
      const seen = new Set<string>()
      const clean: string[] = []
      for (const item of list) {
        if (typeof item === 'string' && item && item !== '__pinned__' && !seen.has(item)) {
          seen.add(item)
          clean.push(item)
          if (clean.length >= 256) break
        }
      }
      if (clean.length > 0) sectionOrder[modeKey] = clean
    }
  }

  const collapsedSections: Record<string, boolean> = {}
  if (isPlainRecord(value.collapsedSections)) {
    for (const [sectionKey, flag] of Object.entries(value.collapsedSections)) {
      if (typeof flag === 'boolean') collapsedSections[sectionKey] = flag
    }
  }

  const pinnedProjects: string[] = []
  const seenPinnedProjects = new Set<string>()
  if (Array.isArray(value.pinnedProjects)) {
    for (const raw of value.pinnedProjects) {
      if (typeof raw !== 'string') continue
      const normalized = normalizePinnedProjectKey(raw)
      if (!normalized || seenPinnedProjects.has(normalized)) continue
      seenPinnedProjects.add(normalized)
      pinnedProjects.push(normalized)
      if (pinnedProjects.length >= MAX_GROUPS) break
    }
  }

  const sidebarRules = normalizeSidebarRulesState(value.sidebarRules, value.sectionHideRules)
  const hasSidebarRules = sidebarRules.rules.length > 0 || sidebarRules.mode === 'whitelist'

  return {
    state: {
      groupMode,
      listCollapsed,
      ...(defaultCollapsed ? { defaultCollapsed: true } : {}),
      groups,
      ...(pinnedProjects.length > 0 ? { pinnedProjects } : {}),
      sessions,
      archivedSessions,
      order,
      ...(Object.keys(sectionOrder).length > 0 ? { sectionOrder } : {}),
      collapsedSections,
      ...(hasSidebarRules ? { sidebarRules } : {}),
    },
    rootExtras,
    groupExtras,
    sessionExtras,
    archivedExtras,
  }
}

function serializeSnapshot(
  state: OrganizationState,
  extras: {
    readonly rootExtras: UnknownBag
    readonly groupExtras: Record<string, UnknownBag>
    readonly sessionExtras: Record<string, UnknownBag>
    readonly archivedExtras: Record<string, UnknownBag>
  },
): Record<string, unknown> {
  const groups = state.groups.map(group => ({
    ...(extras.groupExtras[group.id] ? structuredClone(extras.groupExtras[group.id]) : {}),
    id: group.id,
    name: group.name,
    ...(group.collapsed !== undefined ? { collapsed: group.collapsed } : {}),
  }))

  const sessions: Record<string, unknown> = {}
  for (const [canonical, entry] of Object.entries(state.sessions)) {
    const entryExtras = extras.sessionExtras[canonical]
    const hasKnownData = Boolean(
      entry.groupId
        || entry.unassignedGroup
        || typeof entry.pinned === 'boolean'
        || (entry.tags && entry.tags.length > 0)
        || entry.customTitle
        || typeof entry.hidden === 'boolean'
        || entry.sideParent,
    )
    if (!hasKnownData && (!entryExtras || Object.keys(entryExtras).length === 0)) continue
    sessions[canonical] = {
      ...(entryExtras ? structuredClone(entryExtras) : {}),
      ref: normalizeSessionRef(entry.ref),
      ...(entry.groupId ? { groupId: entry.groupId } : {}),
      ...(!entry.groupId && entry.unassignedGroup ? { unassignedGroup: true } : {}),
      ...(typeof entry.pinned === 'boolean' ? { pinned: entry.pinned } : {}),
      ...(entry.tags && entry.tags.length > 0 ? { tags: [...entry.tags] } : {}),
      ...(entry.customTitle ? { customTitle: entry.customTitle } : {}),
      ...(typeof entry.hidden === 'boolean' ? { hidden: entry.hidden } : {}),
      ...(entry.sideParent ? { sideParent: { ...entry.sideParent } } : {}),
    }
  }

  const archivedSessions: Record<string, unknown> = {}
  for (const [canonical, record] of Object.entries(state.archivedSessions)) {
    const entryExtras = extras.archivedExtras[canonical]
    archivedSessions[canonical] = {
      ...(entryExtras ? structuredClone(entryExtras) : {}),
      ref: normalizeSessionRef(record.ref),
      hostId: record.hostId,
      model: {
        providerId: record.model.providerId,
        modelId: record.model.modelId,
      },
      cwd: record.cwd,
      ...(record.title ? { title: record.title } : {}),
      ...(record.runtimeId ? { runtimeId: record.runtimeId } : {}),
      ...(record.runtimeLabel ? { runtimeLabel: record.runtimeLabel } : {}),
      ...(record.supportedControlActions !== undefined
        ? { supportedControlActions: [...record.supportedControlActions] }
        : {}),
      ...(record.channelTask ? { channelTask: structuredClone(record.channelTask) } : {}),
      archivedAt: record.archivedAt,
      ...(record.status ? { status: record.status } : {}),
      ...(record.localOnly === true ? { localOnly: true } : {}),
    }
  }

  const order: Record<string, string[]> = {}
  for (const [bucket, list] of Object.entries(state.order)) {
    if (list.length > 0) order[bucket] = [...list]
  }

  const sectionOrder: Record<string, string[]> = {}
  if (state.sectionOrder) {
    for (const [modeKey, list] of Object.entries(state.sectionOrder)) {
      const clean = list.filter(id => id && id !== '__pinned__')
      if (clean.length > 0) sectionOrder[modeKey] = clean
    }
  }

  const defaultCollapsed = state.defaultCollapsed === true
  const collapsedSections: Record<string, boolean> = {}
  for (const [sectionKey, collapsed] of Object.entries(state.collapsedSections)) {
    const sectionDefault = isHiddenSubgroupSectionId(sectionKey) ? true : defaultCollapsed
    if (collapsed !== sectionDefault) collapsedSections[sectionKey] = collapsed
  }

  const hasSidebarRules = Boolean(
    state.sidebarRules && (state.sidebarRules.rules.length > 0 || state.sidebarRules.mode === 'whitelist'),
  )
  const sidebarRules = hasSidebarRules && state.sidebarRules
    ? {
      mode: state.sidebarRules.mode,
      rules: state.sidebarRules.rules.map(rule => ({ ...rule })),
    }
    : undefined

  return {
    ...structuredClone(extras.rootExtras),
    groupMode: state.groupMode,
    listCollapsed: state.listCollapsed,
    ...(defaultCollapsed ? { defaultCollapsed: true } : {}),
    groups,
    ...(state.pinnedProjects && state.pinnedProjects.length > 0 ? { pinnedProjects: [...state.pinnedProjects] } : {}),
    sessions,
    ...(Object.keys(archivedSessions).length > 0 ? { archivedSessions } : {}),
    order,
    ...(Object.keys(sectionOrder).length > 0 ? { sectionOrder } : {}),
    collapsedSections,
    ...(sidebarRules ? { sidebarRules } : {}),
  }
}

export class OrganizationStore {
  revision = 0
  state: OrganizationState = emptyOrganizationState()
  readOnly = false
  private rootExtras: UnknownBag = {}
  private groupExtras: Record<string, UnknownBag> = {}
  private sessionExtras: Record<string, UnknownBag> = {}
  private archivedExtras: Record<string, UnknownBag> = {}
  private writes: Promise<unknown> = Promise.resolve()
  readonly docs: Context['documents']

  private constructor(docs: Context['documents']) {
    this.docs = docs
  }

  private applyLoaded(schemaVersion: number, revision: number, value: unknown): void {
    if (schemaVersion !== 1) throw Error('org.incompatible')
    const parsed = parseSnapshot(value)
    this.revision = revision
    this.state = parsed.state
    this.rootExtras = parsed.rootExtras
    this.groupExtras = parsed.groupExtras
    this.sessionExtras = parsed.sessionExtras
    this.archivedExtras = parsed.archivedExtras
    this.readOnly = false
  }

  static async open(docs: Context['documents']): Promise<OrganizationStore> {
    const store = new OrganizationStore(docs)
    const result = await docs.load(ORGANIZATION_DOC_ID)
    if (result.status === 'unavailable') throw Error(result.code)
    if (result.status === 'loaded') {
      try {
        store.applyLoaded(result.snapshot.schemaVersion, result.snapshot.revision, result.snapshot.value)
      } catch (error) {
        store.readOnly = true
        throw error
      }
    }
    return store
  }

  subscribeRemote(onChange: (state: OrganizationState) => void): () => void {
    if (typeof this.docs.subscribe !== 'function') return () => {}
    try {
      return this.docs.subscribe(ORGANIZATION_DOC_ID, result => {
        if (result.status !== 'loaded') return
        if (result.snapshot.revision <= this.revision) return
        try {
          this.applyLoaded(result.snapshot.schemaVersion, result.snapshot.revision, result.snapshot.value)
          onChange(this.state)
        } catch {
          this.readOnly = true
        }
      })
    } catch {
      return () => {}
    }
  }

  mutate(edit: (current: OrganizationState) => OrganizationState): Promise<OrganizationState> {
    const run = this.writes.then(async () => {
      if (this.readOnly) throw Error('org.incompatible')
      for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt++) {
        const next = edit(this.state)
        const payload = serializeSnapshot(next, {
          rootExtras: this.rootExtras,
          groupExtras: this.groupExtras,
          sessionExtras: this.sessionExtras,
          archivedExtras: this.archivedExtras,
        })
        const result = await this.docs.replace({
          contract: 'cordisx.owner-documents/v1',
          documentId: ORGANIZATION_DOC_ID,
          expectedRevision: this.revision,
          schemaVersion: 1,
          value: payload as Parameters<Context['documents']['replace']>[0]['value'],
        })
        if (result.status === 'accepted') {
          this.revision = result.snapshot.revision
          this.state = next
          return next
        }
        if (result.status === 'conflict' && attempt < MAX_CONFLICT_RETRIES) {
          const latest = await this.docs.load(ORGANIZATION_DOC_ID)
          if (latest.status === 'loaded') {
            this.applyLoaded(latest.snapshot.schemaVersion, latest.snapshot.revision, latest.snapshot.value)
            continue
          }
          if (latest.status === 'missing') {
            this.revision = 0
            this.state = emptyOrganizationState()
            this.rootExtras = {}
            this.groupExtras = {}
            this.sessionExtras = {}
            this.archivedExtras = {}
            continue
          }
          throw Error(latest.code)
        }
        throw Error(result.status === 'conflict' ? 'conflict' : result.code)
      }
      throw Error('org.save.failed')
    })
    this.writes = run.catch(() => {})
    return run
  }
}
