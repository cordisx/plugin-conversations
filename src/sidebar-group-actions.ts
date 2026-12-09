import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import type { SessionWithOptionalRuntime } from './archived-sessions.js'
import { modelSelectionKey } from './create-composer.js'
import type { Copy } from './locales.js'
import {
  type ConversationSection,
  type OrganizationState,
  PROJECT_UNASSIGNED_SECTION_ID,
  setSessionGroup,
  toggleSessionPin,
} from './organization.js'
import {
  findTargetForModel,
  isAbsoluteCwd,
  isLocalRuntimeTarget,
  pairedSshWorkspace,
  pickTargetForLocalWorkspace,
  pickTargetForPairedSshWorkspace,
  type RuntimeTarget,
} from './runtime-targets.js'
import { key, type Ref } from './session.js'
import { isCloudRuntimeTarget } from './workspace-picker-model.js'

export type CreateChatIntent = {
  readonly pinOnCreate?: boolean
  readonly targetGroupId?: string
  readonly workspaceCwd?: string
  readonly workspaceHostId?: string
}

/** Normalize an optional creation intent, safely ignoring non-intent values such as DOM events. */
export function normalizeCreateChatIntent(raw: unknown): CreateChatIntent | undefined {
  if (!raw || typeof raw !== 'object' || 'nativeEvent' in raw) return undefined
  const candidate = raw as Record<string, unknown>
  const pinOnCreate = candidate.pinOnCreate === true ? true : undefined
  const targetGroupId = typeof candidate.targetGroupId === 'string' && candidate.targetGroupId.trim()
    ? candidate.targetGroupId.trim()
    : undefined
  const workspaceCwd = typeof candidate.workspaceCwd === 'string' && isAbsoluteCwd(candidate.workspaceCwd)
    ? candidate.workspaceCwd.trim()
    : undefined
  const workspaceHostId = typeof candidate.workspaceHostId === 'string' && candidate.workspaceHostId.trim()
    ? candidate.workspaceHostId.trim()
    : undefined
  if (!pinOnCreate && !targetGroupId && !workspaceCwd) return undefined
  return {
    ...(pinOnCreate ? { pinOnCreate } : {}),
    ...(targetGroupId ? { targetGroupId } : {}),
    ...(workspaceCwd ? { workspaceCwd } : {}),
    ...(workspaceCwd && workspaceHostId ? { workspaceHostId } : {}),
  }
}

/** Whether a sidebar group header row displays hover/focus action buttons (`+` and/or `...`). */
export function shouldShowGroupHeaderActions(section: Pick<ConversationSection, 'kind'>): boolean {
  return section.kind !== 'project-root'
}

function resolveSectionWorkspaceHint(
  section: Pick<ConversationSection, 'projectPath' | 'items'>,
): { readonly workspaceCwd?: string; readonly workspaceHostId?: string } {
  const directPath = section.projectPath?.trim()
  if (directPath && isAbsoluteCwd(directPath)) {
    const matchingItem = section.items.find(item => item.cwd?.trim() === directPath)
    return {
      workspaceCwd: directPath,
      ...(matchingItem?.hostId ? { workspaceHostId: matchingItem.hostId } : {}),
    }
  }
  const itemWithCwd = section.items.find(item => item.cwd && isAbsoluteCwd(item.cwd))
  if (itemWithCwd?.cwd) {
    return {
      workspaceCwd: itemWithCwd.cwd.trim(),
      ...(itemWithCwd.hostId ? { workspaceHostId: itemWithCwd.hostId } : {}),
    }
  }
  return {}
}

/**
 * Resolve the group-scoped New Chat intent for a sidebar group header `+` button.
 * Returns `undefined` when the section should not display a `+` button.
 */
export function resolveGroupNewChatIntent(
  section: Pick<ConversationSection, 'id' | 'kind' | 'groupId' | 'projectPath' | 'items'>,
): CreateChatIntent | undefined {
  if (section.kind === 'pinned') return { pinOnCreate: true }
  if (section.kind === 'custom') {
    return section.groupId ? { targetGroupId: section.groupId } : undefined
  }
  if (section.kind === 'project') {
    if (section.id === PROJECT_UNASSIGNED_SECTION_ID) return {}
    return resolveSectionWorkspaceHint(section)
  }
  if (section.kind === 'native-group') {
    const hint = resolveSectionWorkspaceHint(section)
    return hint.workspaceCwd ? hint : undefined
  }
  if (section.kind === 'ungrouped') return {}
  return undefined
}

export function resolveGroupNewChatLabel(
  section: Pick<ConversationSection, 'kind' | 'label'>,
  t: Copy,
): string {
  if (section.kind === 'pinned') return t('group.new.chat.pinned')
  if (section.kind === 'project' || section.kind === 'native-group') {
    return `${t('group.new.chat.project')}: ${section.label}`
  }
  if (section.kind === 'custom') return `${t('group.new.chat')}: ${section.label}`
  return t('new.chat')
}

/**
 * Resolve workspace/runtime pre-selection when opening New Chat from a project
 * or native-group `+` button, supporting both local paths and paired SSH targets
 * without overwriting the user's local path draft when switching to a remote target.
 */
export function resolveWorkspaceIntentSelection(input: {
  readonly intent?: CreateChatIntent
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly chosen: string
}): { readonly cwd?: string; readonly chosen?: string; readonly providerId?: string } {
  const workspaceCwd = input.intent?.workspaceCwd?.trim()
  if (!workspaceCwd || !isAbsoluteCwd(workspaceCwd)) return {}

  const currentModel = input.models.find(m => modelSelectionKey(m) === input.chosen)
    ?? input.models.find(m => JSON.stringify(m.ref) === input.chosen)
  const currentTarget = currentModel
    ? findTargetForModel(input.runtimeTargets, currentModel.ref, currentModel.hostId)
    : undefined
  const currentPrefs = {
    serviceId: currentTarget?.serviceId,
    modelId: currentModel?.ref.modelId,
  }

  if (input.runtimeTargets.length > 0) {
    const sshMatches = input.runtimeTargets.filter(target => pairedSshWorkspace(target)?.cwd === workspaceCwd)
    const exactHostId = input.intent?.workspaceHostId
    const exactHostMatch = exactHostId
      ? sshMatches.find(target => target.model.hostId === exactHostId)
      : undefined
    const uniqueSshHostIds = new Set(sshMatches.map(target => target.model.hostId))
    const resolvedSshHostId = exactHostMatch?.model.hostId
      ?? (uniqueSshHostIds.size === 1 ? [...uniqueSshHostIds][0] : undefined)

    if (resolvedSshHostId) {
      const pickedRemote = pickTargetForPairedSshWorkspace(
        input.runtimeTargets,
        { hostId: resolvedSshHostId, cwd: workspaceCwd },
        currentPrefs,
      )
      if (pickedRemote) {
        return {
          chosen: modelSelectionKey(pickedRemote.model),
          providerId: pickedRemote.model.ref.providerId,
        }
      }
    }

    const isCurrentLocalNonCloud = Boolean(
      currentTarget && isLocalRuntimeTarget(currentTarget) && !isCloudRuntimeTarget(currentTarget),
    )
    if (!isCurrentLocalNonCloud) {
      const localTargets = input.runtimeTargets.filter(
        target => isLocalRuntimeTarget(target) && !isCloudRuntimeTarget(target),
      )
      const pickedLocal = pickTargetForLocalWorkspace(localTargets, undefined, currentPrefs)
      if (pickedLocal) {
        return {
          cwd: workspaceCwd,
          chosen: modelSelectionKey(pickedLocal.model),
          providerId: pickedLocal.model.ref.providerId,
        }
      }
    }
  }

  return { cwd: workspaceCwd }
}

/**
 * Apply post-creation organization intent (`pinOnCreate`, `targetGroupId`) to
 * the newly created session in `OrganizationState`.
 */
export function applyCreateIntentToOrg(
  state: OrganizationState,
  ref: Ref,
  intent?: CreateChatIntent,
): OrganizationState {
  if (!intent) return state
  let next = state
  if (intent.pinOnCreate) {
    const existingPin = next.sessions[key(ref)]?.pinned
    if (existingPin !== true) {
      next = toggleSessionPin(next, ref, false)
    }
  }
  if (intent.targetGroupId) {
    next = setSessionGroup(next, ref, intent.targetGroupId, false)
  }
  return next
}

/** Best-effort native pin dispatch only when Host explicitly advertises `'pin'` in `supportedControlActions`. */
export async function maybePinSessionNatively(
  platform: Pick<CordisXPlatform, 'tasks'>,
  supportedCapabilities: readonly string[],
  session: CordisXSessionSummary,
): Promise<void> {
  if (!supportedCapabilities.includes('tasks.control')) return
  const actions: readonly string[] | undefined = (session as SessionWithOptionalRuntime).supportedControlActions
  if (!Array.isArray(actions) || !actions.includes('pin')) return
  const control = platform.tasks.control as unknown as (
    input: { readonly action: 'pin'; readonly session: CordisXSessionSummary['ref'] },
  ) => Promise<unknown>
  try {
    await control({ action: 'pin', session: session.ref })
  } catch {
    /* Plugin-local pin in org state already guarantees the session is pinned. */
  }
}
