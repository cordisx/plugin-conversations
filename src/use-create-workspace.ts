import type { CordisXModelDescriptor, CordisXSessionSummary } from 'cordisx/contracts'
import { type MutableRefObject, useMemo, useRef, useState } from 'cordisx/react'
import { useConversationsUiPreferences } from './conversations-ui-preferences.js'
import { type Choices, defaults } from './create-settings.js'
import type { CreateOpenMenu } from './create-target-menus.js'
import { useLayeredConversationsPrefs } from './layered-user-prefs.js'
import type { Copy } from './locales.js'
import { type MeshNodeCatalog, type MeshPeerDescriptor, resolveModelMeshPeer } from './mesh-peer-meta.js'
import { modelSelectionKey } from './model-display.js'
import {
  collectLocalWorkspaces,
  collectMeshPeerWorkspaces,
  collectPairedSshWorkspaces,
  isAbsoluteCwd,
  isLocalRuntimeTarget,
  type PairedSshWorkspaceOption,
  pickTargetForLocalWorkspace,
  pickTargetForMeshPeer,
  pickTargetForPairedSshWorkspace,
  resolveCreateWorkspace,
  type RuntimeTarget,
} from './runtime-targets.js'
import { pushToast } from './toast-notifications.js'
import type { PendingWorkspaceCloneRequest } from './workspace-clone-dialog.js'
import {
  deriveRepoNameFromOrigin,
  fetchWorkspaceGitMeta,
  getCachedWorkspaceGitMeta,
  normalizeDefaultCloneDir,
  useWorkspaceGitMeta,
  type WorkspaceGitMetaBatchRequest,
  workspaceGitMetaKey,
} from './workspace-git-client.js'
import {
  type CloudWorkspaceOption,
  collectCloudWorkspaces,
  isCloudRuntimeTarget,
  type MergedWorkspaceGroup,
  pickTargetForCloudWorkspace,
} from './workspace-picker-model.js'

export function useCreateWorkspaceController(input: {
  readonly t: Copy
  readonly openMenu: CreateOpenMenu
  readonly setOpenMenu: (next: CreateOpenMenu) => void
  readonly closeMenu: (restoreFocus: boolean) => void
  readonly hasRuntimeCatalog: boolean
  readonly runtimeTargets: readonly RuntimeTarget[]
  readonly models: readonly CordisXModelDescriptor[]
  readonly sessions: readonly CordisXSessionSummary[]
  readonly meshCatalog: MeshNodeCatalog
  readonly activeMeshPeer?: MeshPeerDescriptor
  readonly activeNodeId: 'local' | string
  readonly matchedTarget?: RuntimeTarget
  readonly selectedModel?: CordisXModelDescriptor
  readonly chosen: string
  readonly setChosen: (refKey: string) => void
  readonly setProviderFilter: (providerId: string) => void
  readonly setChoices: (choices: Choices) => void
  readonly resolveNextEffort: (nextModel: CordisXModelDescriptor, preserveCurrent: boolean) => string
  readonly cwd: string
  readonly setCwd: (cwd: string) => void
  readonly meshCwdByNode?: Readonly<Record<string, string>>
  readonly onMeshCwdChange?: (nodeId: string, nextCwd: string) => void
  readonly lastRemoteSelectionRef: MutableRefObject<{ readonly selectionKey: string; readonly cwd: string } | undefined>
}) {
  const {
    t,
    openMenu,
    setOpenMenu,
    closeMenu,
    hasRuntimeCatalog,
    runtimeTargets,
    models,
    sessions,
    meshCatalog,
    activeMeshPeer,
    activeNodeId,
    matchedTarget,
    selectedModel,
    chosen,
    setChosen,
    setProviderFilter,
    setChoices,
    resolveNextEffort,
    cwd,
    setCwd,
    meshCwdByNode,
    onMeshCwdChange,
    lastRemoteSelectionRef,
  } = input

  const [customPathDraft, setCustomPathDraft] = useState('')
  const [internalMeshCwdByNode, setInternalMeshCwdByNode] = useState<Readonly<Record<string, string>>>({})
  const [pickerInlineNotice, setPickerInlineNotice] = useState('')
  const [pendingCloneRequest, setPendingCloneRequest] = useState<PendingWorkspaceCloneRequest | null>(null)
  const [clonedLocalDirs, setClonedLocalDirs] = useState<readonly string[]>([])
  const lastLocalTargetKeyRef = useRef<string | undefined>(undefined)

  const effectiveMeshCwdByNode = meshCwdByNode ?? internalMeshCwdByNode
  const updateMeshCwdForNode = (nodeId: string, nextCwd: string) => {
    if (onMeshCwdChange) onMeshCwdChange(nodeId, nextCwd)
    else setInternalMeshCwdByNode(prev => ({ ...prev, [nodeId]: nextCwd }))
  }

  const uiPrefs = useConversationsUiPreferences()
  const layeredPrefs = useLayeredConversationsPrefs()
  const effectiveDefaultCloneDir = normalizeDefaultCloneDir(
    layeredPrefs.synced ? layeredPrefs.effective.defaultCloneDir : uiPrefs.defaultCloneDir,
  )

  const disconnectedRemoteCwd = !matchedTarget && lastRemoteSelectionRef.current?.selectionKey === chosen
    ? lastRemoteSelectionRef.current.cwd
    : undefined
  const activeMeshCwd = activeMeshPeer ? (effectiveMeshCwdByNode[activeMeshPeer.nodeId] ?? '') : ''
  const workspace = resolveCreateWorkspace({
    localCwd: cwd,
    meshCwd: activeMeshCwd,
    target: matchedTarget,
    hasRuntimeCatalog,
    disconnectedRemoteCwd,
  })

  const localTargets = hasRuntimeCatalog
    ? runtimeTargets.filter(target => isLocalRuntimeTarget(target) && !isCloudRuntimeTarget(target))
    : []
  const canUseLocalWorkspace = !hasRuntimeCatalog || localTargets.length > 0
  const cloudOptions = collectCloudWorkspaces(runtimeTargets)
  const pairedSshOptions = collectPairedSshWorkspaces(runtimeTargets)
  const discoveredLocalDirs = collectLocalWorkspaces(sessions, runtimeTargets)

  const localDirectoryOptions = useMemo(() => {
    const ordered: string[] = []
    const seen = new Set<string>()
    const add = (dir: string) => {
      const trimmed = dir.trim()
      if (!trimmed || !isAbsoluteCwd(trimmed) || seen.has(trimmed)) return
      seen.add(trimmed)
      ordered.push(trimmed)
    }
    if (isAbsoluteCwd(cwd)) add(cwd)
    for (const dir of clonedLocalDirs) add(dir)
    for (const dir of discoveredLocalDirs) add(dir)
    return ordered
  }, [cwd, clonedLocalDirs, discoveredLocalDirs])

  const meshWorkspacesByNode = useMemo<Readonly<Record<string, readonly string[]>>>(() => {
    const map: Record<string, readonly string[]> = {}
    for (const peer of meshCatalog.peers) {
      const discovered = collectMeshPeerWorkspaces(sessions, peer.nodeId)
      const currentNodeCwd = (effectiveMeshCwdByNode[peer.nodeId] ?? '').trim()
      if (isAbsoluteCwd(currentNodeCwd) && !discovered.includes(currentNodeCwd)) {
        map[peer.nodeId] = [currentNodeCwd, ...discovered]
      } else {
        map[peer.nodeId] = discovered
      }
    }
    return map
  }, [meshCatalog.peers, sessions, effectiveMeshCwdByNode])

  const gitMetaRequests = useMemo<readonly WorkspaceGitMetaBatchRequest[]>(() => {
    const list: WorkspaceGitMetaBatchRequest[] = []
    if (localDirectoryOptions.length > 0) list.push({ paths: localDirectoryOptions })
    for (const peer of meshCatalog.peers) {
      if (!peer.available) continue
      const dirs = meshWorkspacesByNode[peer.nodeId] ?? []
      if (dirs.length > 0) list.push({ nodeId: peer.nodeId, paths: dirs })
    }
    return list
  }, [localDirectoryOptions, meshCatalog.peers, meshWorkspacesByNode])

  const gitMetaByKey = useWorkspaceGitMeta(gitMetaRequests, openMenu === 'workspace')

  const isCloudSelected = Boolean(matchedTarget && isCloudRuntimeTarget(matchedTarget))

  if (workspace.kind === 'local' && matchedTarget && !isCloudSelected) {
    lastLocalTargetKeyRef.current = modelSelectionKey(matchedTarget.model)
    lastRemoteSelectionRef.current = undefined
  } else if (workspace.kind === 'ssh' && matchedTarget) {
    lastRemoteSelectionRef.current = {
      selectionKey: modelSelectionKey(matchedTarget.model),
      cwd: workspace.cwd,
    }
  }

  const applyTargetSelection = (nextTarget: RuntimeTarget) => {
    setChosen(modelSelectionKey(nextTarget.model))
    setProviderFilter(nextTarget.model.ref.providerId)
    setChoices({ ...defaults, effort: resolveNextEffort(nextTarget.model, true) })
  }

  const switchToLocalTargetIfNeeded = () => {
    if (!hasRuntimeCatalog || (workspace.kind === 'local' && !isCloudSelected)) return
    const nextLocal = pickTargetForLocalWorkspace(localTargets, lastLocalTargetKeyRef.current, {
      serviceId: matchedTarget?.serviceId,
      modelId: selectedModel?.ref.modelId,
    })
    if (nextLocal) applyTargetSelection(nextLocal)
  }

  const clearWorkspace = () => {
    lastRemoteSelectionRef.current = undefined
    setPickerInlineNotice('')
    setCwd('')
    setCustomPathDraft('')
    switchToLocalTargetIfNeeded()
    closeMenu(true)
  }

  const selectLocalDirectory = (nextPath: string) => {
    const trimmed = nextPath.trim()
    if (!isAbsoluteCwd(trimmed)) return
    lastRemoteSelectionRef.current = undefined
    setPickerInlineNotice('')
    setCwd(trimmed)
    switchToLocalTargetIfNeeded()
    setCustomPathDraft('')
    closeMenu(true)
  }

  const selectMeshWorkspace = (peer: MeshPeerDescriptor, nextCwd: string) => {
    if (!peer.available) return
    const trimmed = nextCwd.trim()
    if (trimmed && !isAbsoluteCwd(trimmed)) return
    lastRemoteSelectionRef.current = undefined
    setPickerInlineNotice('')
    updateMeshCwdForNode(peer.nodeId, trimmed)
    if (activeNodeId !== peer.nodeId) {
      const nextMesh = hasRuntimeCatalog
        ? pickTargetForMeshPeer(runtimeTargets, peer.nodeId, {
          serviceId: matchedTarget?.serviceId,
          modelId: selectedModel?.ref.modelId,
        })
        : undefined
      if (nextMesh) {
        applyTargetSelection(nextMesh)
      } else {
        const nextModel = models.find(m => resolveModelMeshPeer(m, meshCatalog)?.nodeId === peer.nodeId)
        if (nextModel) {
          setChosen(modelSelectionKey(nextModel))
          setProviderFilter(nextModel.ref.providerId)
          setChoices({ ...defaults, effort: resolveNextEffort(nextModel, true) })
        }
      }
    }
    setCustomPathDraft('')
    closeMenu(true)
  }

  const handleSwitchRemoteToLocal = async (group: MergedWorkspaceGroup) => {
    const primary = group.primary
    const nodeId = primary.nodeId
    let meta = primary.gitMeta ?? getCachedWorkspaceGitMeta(primary.path, nodeId)
    if (!meta && nodeId) {
      const fetched = await fetchWorkspaceGitMeta([primary.path], nodeId)
      meta = fetched[0] ?? getCachedWorkspaceGitMeta(primary.path, nodeId)
    }

    const originKey = meta?.isGitRepo ? meta.gitOriginKey?.trim() : undefined
    const originUrl = meta?.isGitRepo ? meta.originUrl?.trim() : undefined

    if (originKey) {
      const matchingLocal = localDirectoryOptions.find(localDir => {
        const localMeta = gitMetaByKey.get(workspaceGitMetaKey(localDir)) ?? getCachedWorkspaceGitMeta(localDir)
        return localMeta?.isGitRepo && localMeta.gitOriginKey?.trim() === originKey
      })
      if (matchingLocal) {
        selectLocalDirectory(matchingLocal)
        return
      }
    }

    if (originUrl) {
      setPickerInlineNotice('')
      closeMenu(false)
      setPendingCloneRequest({
        originUrl,
        repoName: deriveRepoNameFromOrigin(originUrl, primary.path),
        remoteNodeLabel: primary.nodeLabel,
        remoteCwd: primary.path,
      })
      return
    }

    const unsupportedMessage = t('workspace.clone.nongit.unsupported')
    setPickerInlineNotice(unsupportedMessage)
    pushToast({
      tone: 'warning',
      message: unsupportedMessage,
      dedupeKey: 'workspace-clone-nongit-unsupported',
    })
  }

  const selectCloudOption = (option: CloudWorkspaceOption) => {
    lastRemoteSelectionRef.current = undefined
    setPickerInlineNotice('')
    const nextCloud = pickTargetForCloudWorkspace(runtimeTargets, option, {
      serviceId: matchedTarget?.serviceId,
      modelId: selectedModel?.ref.modelId,
    })
    if (nextCloud) applyTargetSelection(nextCloud)
    closeMenu(true)
  }

  const selectPairedSshOption = (option: PairedSshWorkspaceOption) => {
    setPickerInlineNotice('')
    const nextRemote = pickTargetForPairedSshWorkspace(runtimeTargets, option, {
      serviceId: matchedTarget?.serviceId,
      modelId: selectedModel?.ref.modelId,
    })
    if (nextRemote) applyTargetSelection(nextRemote)
    closeMenu(true)
  }

  const openWorkspacePicker = () => {
    if (openMenu === 'workspace') {
      closeMenu(true)
      return
    }
    setPickerInlineNotice('')
    setCustomPathDraft(workspace.kind === 'local' ? cwd : workspace.kind === 'mesh' ? workspace.cwd : '')
    setOpenMenu('workspace')
  }

  const handleClonedToLocal = (
    { path, alreadyExisted }: { readonly path: string; readonly alreadyExisted: boolean },
  ) => {
    setClonedLocalDirs(prev => (prev.includes(path) ? prev : [path, ...prev]))
    selectLocalDirectory(path)
    pushToast({
      tone: 'info',
      message: t(alreadyExisted ? 'workspace.clone.reused' : 'workspace.clone.success', { path }),
      dedupeKey: `workspace-clone-ok:${path}`,
    })
  }

  return {
    workspace,
    isCloudSelected,
    canUseLocalWorkspace,
    cloudOptions,
    pairedSshOptions,
    localDirectoryOptions,
    meshWorkspacesByNode,
    gitMetaByKey,
    customPathDraft,
    setCustomPathDraft,
    pickerInlineNotice,
    setPickerInlineNotice,
    pendingCloneRequest,
    setPendingCloneRequest,
    effectiveDefaultCloneDir,
    openWorkspacePicker,
    clearWorkspace,
    selectLocalDirectory,
    selectMeshWorkspace,
    selectCloudOption,
    selectPairedSshOption,
    handleSwitchRemoteToLocal,
    handleClonedToLocal,
  }
}
