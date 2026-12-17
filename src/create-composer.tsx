import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from 'cordisx/react'
import { Button, type MarkdownEditorHandle } from 'cordisx/ui'
import { modelSelectionKey } from './model-display.js'
import { PlusGlyph, type ProviderIconMap, SendArrow } from './brand-icons.js'
import { ComposerAttachMenuIcon, ComposerNoteMenuIcon } from './chat-toolbar.js'
import { attachUnavailableNoteKey, ComposerFileTray } from './composer-file-tray.js'
import { ComposerMarkdownEditor } from './composer-markdown-editor.js'
import { InlineQuotePreviewPopover, useCreateInlineQuotes } from './composer-quote-chips.js'
import { type ComposerDockLocalItem, ComposerStatusDock } from './composer-status-dock.js'
import {
  ComposerSubcard,
  renderRuntimeDetailCard,
  renderWorkspaceDetailCard,
  RuntimeIconSwitcher,
} from './composer-subcard.js'
import type { QuoteChip } from './quote-attachment.js'
import { ComposerStagedAttachments } from './staged-attachment-chips.js'
import type { ComposerFilesController } from './use-composer-files.js'
import { type Choices, defaults } from './create-settings.js'
import { type CreateOpenMenu, CreateTargetMenus } from './create-target-menus.js'
import { ExecutionPermissionMenu } from './execution-permission-menu.js'
import {
  lookupRuntimeDefaultPolicy,
  readLastExecutionPreset,
  type RuntimeDefaultPolicyMap,
  type SessionExecutionPresetId,
  writeLastExecutionPreset,
} from './execution-policy-preference.js'
import { ComposerPopover, hasHostPopover } from './host-popover.js'
import type { Copy } from './locales.js'
import {
  buildMeshNodeCatalog,
  type MeshPeerDescriptor,
  resolveModelMeshPeer,
  resolveTargetMeshPeer,
} from './mesh-peer-meta.js'
import { MeshCreateNodePicker } from './mesh-peer-ui.js'
import {
  creationEfforts,
  modelTargetKey,
  preserveCompatibleEffort,
  resolveCreateFastPolicy,
  restoreRememberedEffort,
} from './reasoning-effort.js'
import {
  collectLocalWorkspaces,
  collectPairedSshWorkspaces,
  findTargetForModel,
  isAbsoluteCwd,
  isLocalRuntimeTarget,
  type PairedSshWorkspaceOption,
  pickDefaultTarget,
  pickTargetForLocalWorkspace,
  pickTargetForPairedSshWorkspace,
  resolveCreateWorkspace,
  type RuntimeTarget,
} from './runtime-targets.js'
import type { Draft } from './session.js'
import { ComposerSkillMenu, useComposerSkills } from './composer-skill-menu.js'
import { inferComposerSkillRuntimeId } from './composer-skills.js'
import { useWorkspaceMentions, WorkspaceMentionMenuItem, WorkspaceMentionOverlay } from './workspace-mention-picker.js'
import type { WorkspaceFileReference } from './workspace-mentions.js'
import { WorkspacePicker } from './workspace-picker.js'
import {
  type CloudWorkspaceOption,
  collectCloudWorkspaces,
  isCloudRuntimeTarget,
  pickTargetForCloudWorkspace,
} from './workspace-picker-model.js'

export { isAbsoluteCwd }

export { modelSelectionKey }

type Props = {
  t: Copy
  platform?: CordisXPlatform
  models: readonly CordisXModelDescriptor[]
  sessions?: readonly CordisXSessionSummary[]
  runtimeTargets?: readonly RuntimeTarget[]
  runtimeDefaultPolicies?: RuntimeDefaultPolicyMap
  providerIcons?: ProviderIconMap
  providerFilter: string
  setProviderFilter: (providerId: string) => void
  chosen: string
  setChosen: (refKey: string) => void
  selectedModel?: CordisXModelDescriptor
  choices: Choices
  setChoices: (choices: Choices) => void
  cwd: string
  setCwd: (cwd: string) => void
  draft: Draft
  onDraftChange: (draft: Draft) => void
  quotes?: readonly QuoteChip[]
  onQuotesChange?: (next: readonly QuoteChip[]) => void
  onRemoveQuote?: (id: string) => void
  fileReferences?: readonly WorkspaceFileReference[]
  onFileReferencesChange?: (next: readonly WorkspaceFileReference[]) => void
  filesController: ComposerFilesController
  busy: boolean
  pending: boolean
  canCreateAndSend: boolean
  docked?: boolean
  onSend: () => void
}

export function CreateComposer({
  t,
  platform,
  models,
  sessions = [],
  runtimeTargets = [],
  runtimeDefaultPolicies,
  providerIcons,
  providerFilter,
  setProviderFilter,
  chosen,
  setChosen,
  selectedModel,
  choices,
  setChoices,
  cwd,
  setCwd,
  draft,
  onDraftChange,
  quotes = [],
  onQuotesChange,
  onRemoveQuote,
  fileReferences,
  onFileReferencesChange,
  filesController,
  busy,
  pending,
  canCreateAndSend,
  docked = false,
  onSend,
}: Props) {
  const [openMenu, setOpenMenu] = useState<CreateOpenMenu>(null)
  const [noteOpen, setNoteOpen] = useState(false)
  const [customPathDraft, setCustomPathDraft] = useState('')
  const toolbarLeftRef = useRef<HTMLDivElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const metaBarRef = useRef<HTMLDivElement>(null)
  const plusWrapRef = useRef<HTMLDivElement>(null)
  const nodeBtnRef = useRef<HTMLButtonElement>(null)
  const runtimeBtnRef = useRef<HTMLButtonElement>(null)
  const providerBtnRef = useRef<HTMLButtonElement>(null)
  const modelBtnRef = useRef<HTMLButtonElement>(null)
  const workspaceBtnRef = useRef<HTMLButtonElement>(null)
  const permissionBtnRef = useRef<HTMLButtonElement>(null)
  const customPathInputRef = useRef<HTMLInputElement>(null)
  const composerBoxRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<MarkdownEditorHandle>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const lastLocalTargetKeyRef = useRef<string | undefined>(undefined)
  const lastRemoteSelectionRef = useRef<{ readonly selectionKey: string; readonly cwd: string } | undefined>(undefined)
  const targetEffortsRef = useRef<Record<string, string>>({})

  const closeMenu = (restoreFocus: boolean) => {
    const current = openMenu
    setOpenMenu(null)
    if (!restoreFocus || !current) return
    const target = current === 'plus'
      ? plusWrapRef.current?.querySelector<HTMLButtonElement>('button') ?? null
      : current === 'node'
      ? nodeBtnRef.current
      : current === 'runtime'
      ? runtimeBtnRef.current
      : current === 'provider'
      ? providerBtnRef.current
      : current === 'workspace'
      ? workspaceBtnRef.current
      : current === 'permission'
      ? permissionBtnRef.current
      : modelBtnRef.current
    requestAnimationFrame(() => target?.focus())
  }

  useEffect(() => {
    if (!openMenu || hasHostPopover()) return
    const onPointerDown = (event: PointerEvent) => {
      const targetNode = event.target as Node
      if (
        (!toolbarLeftRef.current || !toolbarLeftRef.current.contains(targetNode))
        && (!actionsRef.current || !actionsRef.current.contains(targetNode))
        && (!metaBarRef.current || !metaBarRef.current.contains(targetNode))
      ) {
        setOpenMenu(null)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeMenu(true)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openMenu])

  const hasRuntimeCatalog = runtimeTargets.length > 0
  const meshCatalog = buildMeshNodeCatalog({ targets: runtimeTargets, models, sessions })
  const matchedTarget = hasRuntimeCatalog && selectedModel
    ? findTargetForModel(runtimeTargets, selectedModel.ref, selectedModel.hostId)
    : undefined
  const activeMeshPeer = matchedTarget
    ? resolveTargetMeshPeer(matchedTarget, meshCatalog)
    : resolveModelMeshPeer(selectedModel, meshCatalog)
  const activeNodeId: 'local' | string = activeMeshPeer ? activeMeshPeer.nodeId : 'local'
  const nodeScopedTargets = meshCatalog.hasMeshPeers
    ? (activeNodeId === 'local'
      ? runtimeTargets.filter(rt => !resolveTargetMeshPeer(rt, meshCatalog))
      : runtimeTargets.filter(rt => resolveTargetMeshPeer(rt, meshCatalog)?.nodeId === activeNodeId))
    : runtimeTargets
  const effectiveTargets = nodeScopedTargets.length > 0 ? nodeScopedTargets : runtimeTargets
  const nodeScopedModels = meshCatalog.hasMeshPeers
    ? (activeNodeId === 'local'
      ? models.filter(m => !resolveModelMeshPeer(m, meshCatalog))
      : models.filter(m => resolveModelMeshPeer(m, meshCatalog)?.nodeId === activeNodeId))
    : models
  const effectiveModels = nodeScopedModels.length > 0 ? nodeScopedModels : models
  const hasLocalNodeTargets = hasRuntimeCatalog
    ? runtimeTargets.some(rt => !resolveTargetMeshPeer(rt, meshCatalog))
    : models.some(m => !resolveModelMeshPeer(m, meshCatalog))
  const defaultTarget = hasRuntimeCatalog ? pickDefaultTarget(effectiveTargets) : undefined
  const runtimes = hasRuntimeCatalog
    ? [...new Map(effectiveTargets.map(rt => [rt.runtimeId, rt.runtimeLabel])).entries()].map(([id, label]) => ({
      id,
      label,
    }))
    : []
  const activeRuntimeId = matchedTarget?.runtimeId ?? defaultTarget?.runtimeId
  const [selectedPermissionPreset, setSelectedPermissionPreset] = useState<SessionExecutionPresetId | undefined>(() =>
    readLastExecutionPreset(activeRuntimeId)
  )
  useEffect(() => {
    setSelectedPermissionPreset(readLastExecutionPreset(activeRuntimeId))
  }, [activeRuntimeId])
  const activeRuntimeDefaultPolicy = lookupRuntimeDefaultPolicy(runtimeDefaultPolicies, activeRuntimeId)
  const runtimeScopedTargets = activeRuntimeId
    ? effectiveTargets.filter(rt => rt.runtimeId === activeRuntimeId)
    : effectiveTargets
  const services = hasRuntimeCatalog
    ? [...new Map(runtimeScopedTargets.map(rt => [rt.serviceId, rt.serviceLabel])).entries()].map(([id, label]) => ({
      id,
      label,
    }))
    : []
  const activeServiceId = matchedTarget?.serviceId ?? pickDefaultTarget(runtimeScopedTargets)?.serviceId
  const activeProviderKey = hasRuntimeCatalog ? (activeServiceId ?? '') : providerFilter
  const providers = [...new Set(effectiveModels.map(m => m.ref.providerId))]
  const filteredModels = hasRuntimeCatalog
    ? (activeServiceId
      ? runtimeScopedTargets
        .filter(rt => rt.serviceId === activeServiceId)
        .map(rt => rt.model)
      : runtimeScopedTargets.map(rt => rt.model))
    : (providerFilter ? effectiveModels.filter(m => m.ref.providerId === providerFilter) : effectiveModels)

  const features = selectedModel?.features ?? []
  const supportsCreationSettings = features.includes('creation-settings/v1')
  const efforts = creationEfforts(selectedModel)
  const hasMcp = supportsCreationSettings && features.includes('restrict-configured-mcp/v1')

  const selectEffort = (nextEffort: string) => {
    if (selectedModel) {
      const targetKey = modelTargetKey({
        hostId: selectedModel.hostId,
        providerId: selectedModel.ref.providerId,
        modelId: selectedModel.ref.modelId,
      })
      if (nextEffort) targetEffortsRef.current[targetKey] = nextEffort
      else delete targetEffortsRef.current[targetKey]
    }
    setChoices({ ...choices, effort: nextEffort })
  }

  const selectFastMode = (enabled: boolean) => {
    if (!resolveCreateFastPolicy(selectedModel).writable) return
    setChoices({ ...choices, fastMode: enabled })
  }

  const selectRuntime = (runtimeId: string) => {
    if (runtimeId !== activeRuntimeId || !matchedTarget) {
      const nextTarget = pickDefaultTarget(effectiveTargets.filter(item => item.runtimeId === runtimeId))
      if (nextTarget) {
        if (isLocalRuntimeTarget(nextTarget)) lastRemoteSelectionRef.current = undefined
        setChosen(modelSelectionKey(nextTarget.model))
        setProviderFilter(nextTarget.model.ref.providerId)
        setChoices({ ...defaults, effort: resolveNextEffort(nextTarget.model, false) })
      }
    }
    closeMenu(true)
  }

  const selectLocalNode = () => {
    if (activeNodeId === 'local') return
    if (hasRuntimeCatalog) {
      const nextTarget = pickDefaultTarget(runtimeTargets.filter(rt => !resolveTargetMeshPeer(rt, meshCatalog)))
      if (nextTarget) {
        if (isLocalRuntimeTarget(nextTarget)) lastRemoteSelectionRef.current = undefined
        setChosen(modelSelectionKey(nextTarget.model))
        setProviderFilter(nextTarget.model.ref.providerId)
        setChoices({ ...defaults, effort: resolveNextEffort(nextTarget.model, false) })
      }
      return
    }
    const nextModel = models.find(m => !resolveModelMeshPeer(m, meshCatalog))
    if (nextModel) {
      setChosen(modelSelectionKey(nextModel))
      setProviderFilter(nextModel.ref.providerId)
      setChoices({ ...defaults, effort: resolveNextEffort(nextModel, false) })
    }
  }

  const selectMeshPeerNode = (peer: MeshPeerDescriptor) => {
    if (!peer.available || activeNodeId === peer.nodeId) return
    lastRemoteSelectionRef.current = undefined
    if (hasRuntimeCatalog) {
      const peerTargets = runtimeTargets.filter(rt => resolveTargetMeshPeer(rt, meshCatalog)?.nodeId === peer.nodeId)
      const nextTarget = pickDefaultTarget(peerTargets)
      if (nextTarget) {
        setChosen(modelSelectionKey(nextTarget.model))
        setProviderFilter(nextTarget.model.ref.providerId)
        setChoices({ ...defaults, effort: resolveNextEffort(nextTarget.model, false) })
      }
      return
    }
    const nextModel = models.find(m => resolveModelMeshPeer(m, meshCatalog)?.nodeId === peer.nodeId)
    if (nextModel) {
      setChosen(modelSelectionKey(nextModel))
      setProviderFilter(nextModel.ref.providerId)
      setChoices({ ...defaults, effort: resolveNextEffort(nextModel, false) })
    }
  }

  const resolveNextEffort = (nextModel: CordisXModelDescriptor, preserveCurrent: boolean): string => {
    const allowed = creationEfforts(nextModel)
    if (allowed.length === 0) return ''
    const remembered = restoreRememberedEffort({
      targetEfforts: targetEffortsRef.current,
      model: nextModel,
      allowedEfforts: allowed,
    })
    if (remembered) return remembered
    if (!preserveCurrent) return ''
    return preserveCompatibleEffort(nextModel, choices.effort || undefined) ?? ''
  }

  const disconnectedRemoteCwd = !matchedTarget && lastRemoteSelectionRef.current?.selectionKey === chosen
    ? lastRemoteSelectionRef.current.cwd
    : undefined
  const workspace = resolveCreateWorkspace({
    localCwd: cwd,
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
  const localDirectoryOptions = isAbsoluteCwd(cwd) && !discoveredLocalDirs.includes(cwd.trim())
    ? [cwd.trim(), ...discoveredLocalDirs]
    : discoveredLocalDirs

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
    setCwd('')
    setCustomPathDraft('')
    switchToLocalTargetIfNeeded()
    closeMenu(true)
  }

  const selectLocalDirectory = (nextPath: string) => {
    const trimmed = nextPath.trim()
    if (!isAbsoluteCwd(trimmed)) return
    lastRemoteSelectionRef.current = undefined
    setCwd(trimmed)
    switchToLocalTargetIfNeeded()
    setCustomPathDraft('')
    closeMenu(true)
  }

  const selectCloudOption = (option: CloudWorkspaceOption) => {
    lastRemoteSelectionRef.current = undefined
    const nextCloud = pickTargetForCloudWorkspace(runtimeTargets, option, {
      serviceId: matchedTarget?.serviceId,
      modelId: selectedModel?.ref.modelId,
    })
    if (nextCloud) applyTargetSelection(nextCloud)
    closeMenu(true)
  }

  const selectPairedSshOption = (option: PairedSshWorkspaceOption) => {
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
    setCustomPathDraft(workspace.kind === 'local' ? cwd : '')
    setOpenMenu('workspace')
  }

  const isNoWorkspace = !isCloudSelected && workspace.kind === 'local' && !workspace.cwd
  const cwdValid = workspace.valid || isNoWorkspace || isCloudSelected
  const runtimeMatched = !hasRuntimeCatalog || !!matchedTarget
  const showNote = noteOpen || !!draft.note
  const hasFiles = filesController.files.length > 0
  const hasPathAttachments = (filesController.readyStagedAttachments?.length ?? 0) > 0
  const filesBlocked = filesController.reading
    || Boolean(filesController.stagedUploading)
    || filesController.pasteRejectionBlocked
    || (hasFiles && !filesController.sendEvaluation.allowed)
  const focusComposer = () => {
    requestAnimationFrame(() => {
      if (hasHostPopover()) editorRef.current?.focus()
      else textareaRef.current?.focus()
    })
  }
  const createInlineQuotes = useCreateInlineQuotes({
    draftText: draft.text,
    quotes,
    onReplaceDraftText: (nextText, nextCaret) => {
      onDraftChange({ ...draft, text: nextText })
      if (nextCaret !== undefined) {
        requestAnimationFrame(() => {
          if (hasHostPopover()) {
            editorRef.current?.focus()
            editorRef.current?.setSelection(nextCaret, nextCaret)
          } else if (textareaRef.current) {
            textareaRef.current.focus()
            textareaRef.current.setSelectionRange(nextCaret, nextCaret)
          }
        })
      }
    },
    onQuotesChange,
    onRemoveQuote,
    onFocusComposer: focusComposer,
  })
  const mentionCwd = !isCloudSelected && workspace.kind === 'local' && workspace.valid && workspace.cwd.trim()
    ? workspace.cwd
    : undefined
  const workspaceMentions = useWorkspaceMentions({
    platform,
    cwd: mentionCwd,
    text: draft.text,
    disabled: busy,
    references: fileReferences,
    onReferencesChange: onFileReferencesChange,
    onReplaceText: nextText => onDraftChange({ ...draft, text: nextText }),
    onFocusComposer: focusComposer,
    editorRef,
    textareaRef,
  })
  const skillRuntimeId = activeRuntimeId ?? inferComposerSkillRuntimeId(selectedModel?.ref.providerId ?? providerFilter)
  const composerSkills = useComposerSkills({
    workspacePath: mentionCwd,
    runtimeId: skillRuntimeId,
    text: draft.text,
    disabled: busy,
    suppressed: workspaceMentions.mode !== 'closed',
    onReplaceText: nextText => {
      createInlineQuotes.syncWithDraftText(nextText)
      onDraftChange({ ...draft, text: nextText })
    },
    onFocusComposer: focusComposer,
    editorRef,
    textareaRef,
  })
  const hasOutgoingContent = Boolean(
    draft.text.trim() || quotes.length > 0 || workspaceMentions.references.length > 0 || hasFiles || hasPathAttachments,
  )
  const isSelectedMeshPeerOffline = Boolean(activeMeshPeer && !activeMeshPeer.available)
  const sendDisabled = busy || pending || !canCreateAndSend || !selectedModel || !runtimeMatched || !cwdValid
    || isSelectedMeshPeerOffline || !hasOutgoingContent || filesBlocked
  const handleComposerKeyDown = (
    e: ReactKeyboardEvent<HTMLTextAreaElement>,
    readSel?: () => { readonly start: number; readonly end: number },
  ) => {
    if (workspaceMentions.handleComposerKeyDown(e, readSel) || composerSkills.handleComposerKeyDown(e)) return
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing && !sendDisabled) {
      e.preventDefault()
      onSend()
    }
  }
  const attachHint = filesController.stagingMode === 'path-based'
    ? t('attach.hint.path.files')
    : undefined

  return (
    <div className='cx-create-stage' data-docked={docked ? 'true' : undefined}>
      <div className='cx-create-composer-frame'>
        <ComposerFileTray
          t={t}
          files={filesController.files}
          sendEvaluation={filesController.sendEvaluation}
          rejections={filesController.rejections}
          disabledPasteNames={filesController.disabledPasteNames}
          pasteRejectionBlocked={filesController.pasteRejectionBlocked}
          busy={busy}
          onRemoveFile={filesController.removeFile}
          onDismissNotices={filesController.dismissNotices}
        />
        <div className='cx-composer-stack'>
          <div
            ref={composerBoxRef}
            className='cx-composer-box'
            onPaste={filesController.handlePaste}
            {...(filesController.dropZoneProps ?? {})}
          >
            <WorkspaceMentionOverlay t={t} controller={workspaceMentions} disabled={busy} />
            <ComposerSkillMenu t={t} controller={composerSkills} />
            <ComposerStagedAttachments t={t} controller={filesController} busy={busy} />
            <InlineQuotePreviewPopover
              t={t}
              preview={createInlineQuotes.preview}
              anchorContainerRef={composerBoxRef}
            />
            <input
              ref={filesController.inputRef}
              type='file'
              multiple
              hidden
              accept={filesController.capability.acceptAttr}
              className='cx-composer-file-input'
              tabIndex={-1}
              aria-hidden='true'
              onChange={filesController.handleFileInputChange}
            />
            {hasHostPopover()
              ? (
                <ComposerMarkdownEditor
                  ref={editorRef}
                  embedded
                  className='cx-composer-editor'
                  aria-label={t('message')}
                  placeholder={t('message.placeholder')}
                  disabled={busy}
                  maxLength={24000}
                  value={draft.text}
                  inlineReplacements={createInlineQuotes.inlineReplacements}
                  onInlineReplacementHover={createInlineQuotes.preview.onInlineReplacementHover}
                  onInlineReplacementClick={createInlineQuotes.preview.onInlineReplacementClick}
                  onInlineReplacementRemove={createInlineQuotes.handleRemoveInlineQuote}
                  onValueChange={text => {
                    createInlineQuotes.syncWithDraftText(text)
                    onDraftChange({ ...draft, text })
                    workspaceMentions.handleTextChange(text)
                    composerSkills.handleTextChange(text)
                  }}
                  onSelectionChange={selection => {
                    workspaceMentions.handleSelectionChange(selection)
                    composerSkills.handleSelectionChange(selection)
                  }}
                  onKeyDown={e =>
                    handleComposerKeyDown(
                      e,
                      () => editorRef.current?.getSelection() ?? { start: 0, end: 0 },
                    )}
                />
              )
              : (
                <textarea
                  ref={textareaRef}
                  className='cx-composer-textarea'
                  aria-label={t('message')}
                  placeholder={t('message.placeholder')}
                  disabled={busy}
                  value={draft.text}
                  maxLength={24000}
                  onChange={e => {
                    const nextText = e.currentTarget.value
                    createInlineQuotes.syncWithDraftText(nextText)
                    onDraftChange({ ...draft, text: nextText })
                    workspaceMentions.handleTextareaChange(e)
                    composerSkills.handleTextareaChange(e)
                  }}
                  onSelect={e => {
                    workspaceMentions.handleTextareaSelect(e)
                    composerSkills.handleTextareaSelect(e)
                  }}
                  onKeyDown={e => handleComposerKeyDown(e)}
                />
              )}
            {showNote && (
              <div className='cx-note-panel'>
                <div className='cx-note-header'>
                  <span className='cx-note-label'>{t('note')}</span>
                  {!draft.note && (
                    <Button
                      variant='ghost'
                      presentation='icon'
                      className='cx-note-close'
                      aria-label={t('cancel')}
                      title={t('cancel')}
                      onClick={() => setNoteOpen(false)}
                    >
                      <span aria-hidden='true'>×</span>
                    </Button>
                  )}
                </div>
                <textarea
                  ref={noteRef}
                  className='cx-chat-input cx-note-textarea'
                  aria-label={t('note')}
                  placeholder={t('note.placeholder')}
                  disabled={busy}
                  value={draft.note}
                  maxLength={4000}
                  onChange={e => onDraftChange({ ...draft, note: e.currentTarget.value })}
                />
              </div>
            )}
            <div className='cx-composer-bar'>
              <div className='cx-composer-left' ref={toolbarLeftRef}>
                <div ref={plusWrapRef}>
                  <ComposerPopover
                    open={openMenu === 'plus'}
                    onOpenChange={next => setOpenMenu(next ? 'plus' : null)}
                    role='menu'
                    aria-label={t('more.actions')}
                    className='cx-composer-menu'
                    trigger={
                      <Button
                        variant='ghost'
                        presentation='icon'
                        className='cx-composer-plus'
                        aria-label={t('more.actions')}
                        title={t('more.actions')}
                        aria-haspopup='menu'
                        aria-expanded={openMenu === 'plus'}
                        onClick={() => setOpenMenu(current => current === 'plus' ? null : 'plus')}
                      >
                        <PlusGlyph />
                      </Button>
                    }
                    content={
                      <>
                        <button
                          type='button'
                          role='menuitem'
                          className='cx-composer-menu-item'
                          aria-pressed={showNote}
                          title={t('add.note')}
                          onClick={() => {
                            setOpenMenu(null)
                            if (showNote && !draft.note) {
                              setNoteOpen(false)
                            } else {
                              setNoteOpen(true)
                              requestAnimationFrame(() => noteRef.current?.focus())
                            }
                          }}
                        >
                          <ComposerNoteMenuIcon />
                          <span className='cx-composer-menu-label'>{t('add.note')}</span>
                        </button>
                        <WorkspaceMentionMenuItem
                          t={t}
                          hasWorkspace={workspaceMentions.hasWorkspace}
                          disabled={busy}
                          disabledReason={isCloudSelected || workspace.kind === 'ssh'
                            ? t('mentions.remote.unavailable')
                            : t('mentions.no.workspace')}
                          onSelect={() => {
                            setOpenMenu(null)
                            workspaceMentions.openBrowsePicker()
                          }}
                        />
                        {filesController.capability.canSelectText
                          ? (
                            <button
                              type='button'
                              role='menuitem'
                              className='cx-composer-menu-item'
                              disabled={busy}
                              title={attachHint ?? t('attach.file')}
                              onClick={() => {
                                setOpenMenu(null)
                                filesController.openFilePicker()
                              }}
                            >
                              <ComposerAttachMenuIcon />
                              <span className='cx-composer-menu-label'>{t('attach.file')}</span>
                            </button>
                          )
                          : (
                            <button
                              type='button'
                              role='menuitem'
                              className='cx-composer-menu-item cx-composer-menu-item-disabled'
                              disabled
                              aria-disabled='true'
                              title={t(attachUnavailableNoteKey(filesController.capability.unavailableReason))}
                            >
                              <ComposerAttachMenuIcon />
                              <span className='cx-composer-menu-text'>
                                <span className='cx-menu-item-title'>{t('attach.file')}</span>
                                <span className='cx-menu-item-note'>
                                  {t(attachUnavailableNoteKey(filesController.capability.unavailableReason))}
                                </span>
                              </span>
                            </button>
                          )}
                      </>
                    }
                  />
                </div>

                {meshCatalog.hasMeshPeers && (
                  <MeshCreateNodePicker
                    t={t}
                    catalog={meshCatalog}
                    activeNodeId={activeNodeId}
                    hasLocalTargets={hasLocalNodeTargets}
                    open={openMenu === 'node'}
                    onOpenChange={next => setOpenMenu(next ? 'node' : null)}
                    onSelectLocal={selectLocalNode}
                    onSelectPeer={selectMeshPeerNode}
                    triggerRef={nodeBtnRef}
                    busy={busy}
                  />
                )}

                <CreateTargetMenus
                  t={t}
                  openMenu={openMenu}
                  setOpenMenu={setOpenMenu}
                  closeMenu={closeMenu}
                  busy={busy}
                  hasRuntimeCatalog={hasRuntimeCatalog}
                  runtimeScopedTargets={runtimeScopedTargets}
                  allRuntimeTargets={effectiveTargets}
                  services={services}
                  providers={providers}
                  models={effectiveModels}
                  filteredModels={filteredModels}
                  matchedTarget={matchedTarget}
                  activeRuntimeId={activeRuntimeId}
                  activeServiceId={activeServiceId}
                  activeProviderKey={activeProviderKey}
                  providerFilter={providerFilter}
                  setProviderFilter={setProviderFilter}
                  chosen={chosen}
                  setChosen={setChosen}
                  selectedModel={selectedModel}
                  choices={choices}
                  setChoices={setChoices}
                  onSelectEffort={selectEffort}
                  onSelectFastMode={selectFastMode}
                  resolveNextEffort={resolveNextEffort}
                  efforts={efforts}
                  providerIcons={providerIcons}
                  providerBtnRef={providerBtnRef}
                  modelBtnRef={modelBtnRef}
                />
              </div>

              <div className='cx-composer-actions' ref={actionsRef}>
                <ExecutionPermissionMenu
                  t={t}
                  policy={undefined}
                  runtimeId={activeRuntimeId}
                  defaultPolicy={activeRuntimeDefaultPolicy}
                  selectedPreset={selectedPermissionPreset}
                  onSelectPreset={preset => {
                    writeLastExecutionPreset(preset, activeRuntimeId)
                    setSelectedPermissionPreset(preset)
                  }}
                  open={openMenu === 'permission'}
                  onOpenChange={next => setOpenMenu(next ? 'permission' : null)}
                  triggerRef={permissionBtnRef}
                  busy={busy}
                  align='end'
                />
                <Button
                  variant='primary'
                  presentation='icon'
                  className='cx-composer-send'
                  disabled={sendDisabled}
                  aria-label={canCreateAndSend ? t('create.send') : t('capability.missing')}
                  title={canCreateAndSend
                    ? `${t('create.send')} (${t('shortcut.submit')})`
                    : t('capability.missing')}
                  onClick={onSend}
                >
                  <SendArrow />
                </Button>
              </div>
            </div>
          </div>

          <ComposerStatusDock
            t={t}
            hasTopBar={false}
            localItems={[
              {
                id: 'workspace',
                label: () => t('composer.status.item.workspace'),
                defaultZone: 'bottom-left',
                defaultOrder: 10,
                interactive: true,
                popoverOpen: openMenu === 'workspace',
                render: () => (
                  <>
                    <WorkspacePicker
                      t={t}
                      open={openMenu === 'workspace'}
                      busy={busy}
                      cwd={cwd}
                      workspace={workspace}
                      matchedTarget={matchedTarget}
                      canUseLocalWorkspace={canUseLocalWorkspace}
                      cloudOptions={cloudOptions}
                      localDirectoryOptions={localDirectoryOptions}
                      pairedSshOptions={pairedSshOptions}
                      customPathDraft={customPathDraft}
                      onCustomPathDraftChange={setCustomPathDraft}
                      workspaceBtnRef={workspaceBtnRef}
                      customPathInputRef={customPathInputRef}
                      onOpenWorkspacePicker={openWorkspacePicker}
                      onClose={closeMenu}
                      onClearWorkspace={clearWorkspace}
                      onSelectCloudOption={selectCloudOption}
                      onSelectLocalDirectory={selectLocalDirectory}
                      onSelectPairedSshOption={selectPairedSshOption}
                    />
                    {hasMcp && (
                      <details className='cx-disclosure cx-mcp-disclosure'>
                        <summary className='cx-disclosure-summary'>{t('mcp.services')}</summary>
                        <div className='cx-disclosure-panel'>
                          <label className='cx-chat-label'>
                            <span className='cx-label-text'>{t('mcp.services')}</span>
                            <select
                              className='cx-chat-input cx-select'
                              aria-label={t('mcp.services')}
                              value={choices.mcp}
                              onChange={e => setChoices({ ...choices, mcp: e.currentTarget.value as Choices['mcp'] })}
                            >
                              <option value='default'>{t('provider.default')}</option>
                              {features.includes('review-mcp/v1') && <option value='review'>{t('review.mcp')}</option>}
                              <option value='all'>{t('disable.configured')}</option>
                              <option value='named'>{t('disable.named')}</option>
                            </select>
                          </label>
                          {choices.mcp === 'named' && (
                            <label className='cx-chat-label'>
                              <span className='cx-label-text'>{t('server.names')}</span>
                              <input
                                className='cx-chat-input'
                                maxLength={4159}
                                value={choices.names}
                                onChange={e => setChoices({ ...choices, names: e.currentTarget.value })}
                              />
                            </label>
                          )}
                        </div>
                      </details>
                    )}
                  </>
                ),
                renderDetail: () =>
                  renderWorkspaceDetailCard({
                    t,
                    explicitKind: isCloudSelected
                      ? 'cloud'
                      : workspace.kind === 'ssh' || workspace.kind === 'disconnected-remote'
                          || workspace.kind === 'invalid-remote'
                      ? 'remote'
                      : cwd.trim()
                      ? 'local'
                      : 'none',
                    explicitPath: cwd.trim() || undefined,
                    explicitDisconnected: workspace.kind === 'disconnected-remote',
                  }),
              },
              {
                id: 'runtime',
                label: () => t('composer.status.item.runtime'),
                defaultZone: 'bottom-right',
                defaultOrder: 10,
                interactive: true,
                popoverOpen: openMenu === 'runtime',
                render: () => (
                  <RuntimeIconSwitcher
                    t={t}
                    hasRuntimeCatalog={hasRuntimeCatalog}
                    runtimes={runtimes}
                    activeRuntimeId={activeRuntimeId}
                    activeRuntimeLabel={matchedTarget?.runtimeLabel ?? defaultTarget?.runtimeLabel}
                    open={openMenu === 'runtime'}
                    onOpenChange={next => setOpenMenu(next ? 'runtime' : null)}
                    onSelectRuntime={selectRuntime}
                    triggerRef={runtimeBtnRef}
                    disabled={busy}
                    suppressHoverTooltip
                  />
                ),
                renderDetail: () =>
                  renderRuntimeDetailCard({
                    t,
                    runtimeId: activeRuntimeId,
                    runtimeLabel: matchedTarget?.runtimeLabel ?? defaultTarget?.runtimeLabel,
                    providerLabel: matchedTarget?.serviceLabel ?? selectedModel?.ref.providerId,
                    modelId: selectedModel?.ref.modelId,
                    hasRuntimeCatalog,
                  }),
              },
            ] satisfies readonly ComposerDockLocalItem[]}
          >
            <ComposerSubcard t={t} containerRef={metaBarRef} />
          </ComposerStatusDock>
        </div>
        {!cwdValid && (
          <p className='cx-cwd-hint' role='status'>
            {workspace.kind === 'disconnected-remote'
              ? t('workspace.ssh.disconnected')
              : workspace.kind === 'invalid-remote'
              ? t('workspace.ssh.invalid')
              : t('cwd.required')}
          </p>
        )}
      </div>
    </div>
  )
}
