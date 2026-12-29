import type { CordisXModelDescriptor, CordisXPlatform, CordisXSessionSummary } from 'cordisx/contracts'
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from 'cordisx/react'
import { Button, type MarkdownEditorHandle } from 'cordisx/ui'
import { modelSelectionKey } from './model-display.js'
import { PlusGlyph, type ProviderIconMap, SendArrow } from './brand-icons.js'
import { ComposerAttachMenuIcon, ComposerNoteMenuIcon } from './chat-toolbar.js'
import { attachUnavailableNoteKey, ComposerFileTray } from './composer-file-tray.js'
import { ComposerUiReviewBar } from './composer-ui-review-bar.js'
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
import {
  applyComposerNewlineToEditor,
  resolveComposerIdleKeyAction,
  useConversationsComposerShortcuts,
} from './host-shortcuts.js'
import { useImeCompositionGuard } from './ime-composition.js'
import type { Copy } from './locales.js'
import { useLiveExternalMeshPeers } from './mesh-live-peers.js'
import { buildMeshNodeCatalog, resolveModelMeshPeer, resolveTargetMeshPeer } from './mesh-peer-meta.js'
import {
  creationEfforts,
  modelTargetKey,
  preserveCompatibleEffort,
  resolveCreateFastPolicy,
  restoreRememberedEffort,
} from './reasoning-effort.js'
import {
  collectRuntimeOptions,
  deduplicateRuntimeServices,
  findTargetForModel,
  isAbsoluteCwd,
  isLocalRuntimeTarget,
  pickDefaultTarget,
  resolveCanonicalServiceId,
  type RuntimeTarget,
} from './runtime-targets.js'
import type { Draft } from './session.js'
import { ComposerSkillMenu, useComposerSkills } from './composer-skill-menu.js'
import { inferComposerSkillRuntimeId } from './composer-skills.js'
import { useCreateWorkspaceController } from './use-create-workspace.js'
import type { ChatPaneUiReviewCommentsBinding } from './use-ui-review-comments.js'
import { WorkspaceCloneDialog } from './workspace-clone-dialog.js'
import { useWorkspaceMentions, WorkspaceMentionMenuItem, WorkspaceMentionOverlay } from './workspace-mention-picker.js'
import type { WorkspaceFileReference } from './workspace-mentions.js'
import { WorkspacePicker } from './workspace-picker.js'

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
  meshCwdByNode?: Readonly<Record<string, string>>
  onMeshCwdChange?: (nodeId: string, nextCwd: string) => void
  draft: Draft
  onDraftChange: (draft: Draft) => void
  quotes?: readonly QuoteChip[]
  onQuotesChange?: (next: readonly QuoteChip[]) => void
  onRemoveQuote?: (id: string) => void
  fileReferences?: readonly WorkspaceFileReference[]
  onFileReferencesChange?: (next: readonly WorkspaceFileReference[]) => void
  pendingReviewCommentCount?: number
  uiReviewComments?: ChatPaneUiReviewCommentsBinding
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
  meshCwdByNode,
  onMeshCwdChange,
  draft,
  onDraftChange,
  quotes = [],
  onQuotesChange,
  onRemoveQuote,
  fileReferences,
  onFileReferencesChange,
  pendingReviewCommentCount = 0,
  uiReviewComments,
  filesController,
  busy,
  pending,
  canCreateAndSend,
  docked = false,
  onSend,
}: Props) {
  const [openMenu, setOpenMenu] = useState<CreateOpenMenu>(null)
  const [noteOpen, setNoteOpen] = useState(false)
  const toolbarLeftRef = useRef<HTMLDivElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const metaBarRef = useRef<HTMLDivElement>(null)
  const plusWrapRef = useRef<HTMLDivElement>(null)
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
  const lastRemoteSelectionRef = useRef<{ readonly selectionKey: string; readonly cwd: string } | undefined>(undefined)
  const targetEffortsRef = useRef<Record<string, string>>({})

  const closeMenu = (restoreFocus: boolean) => {
    const current = openMenu
    setOpenMenu(null)
    if (!restoreFocus || !current) return
    const target = current === 'plus'
      ? plusWrapRef.current?.querySelector<HTMLButtonElement>('button') ?? null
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
  const externalMeshPeers = useLiveExternalMeshPeers({
    t,
    sessions,
    models,
    runtimeTargets,
    enabled: openMenu === 'workspace',
  })
  const meshCatalog = buildMeshNodeCatalog({
    targets: runtimeTargets,
    models,
    sessions,
    externalPeers: externalMeshPeers,
  })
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
  const defaultTarget = hasRuntimeCatalog ? pickDefaultTarget(effectiveTargets) : undefined
  const runtimes = hasRuntimeCatalog ? collectRuntimeOptions(effectiveTargets) : []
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
  const services = hasRuntimeCatalog ? deduplicateRuntimeServices(runtimeScopedTargets) : []
  const activeServiceId = matchedTarget
    ? resolveCanonicalServiceId(matchedTarget)
    : (() => {
      const def = pickDefaultTarget(runtimeScopedTargets)
      return def ? resolveCanonicalServiceId(def) : undefined
    })()
  const activeProviderKey = hasRuntimeCatalog ? (activeServiceId ?? '') : providerFilter
  const providers = [...new Set(effectiveModels.map(m => m.ref.providerId))]
  const filteredModels = hasRuntimeCatalog
    ? (activeServiceId
      ? runtimeScopedTargets
        .filter(rt => resolveCanonicalServiceId(rt) === activeServiceId)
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

  const wsCtrl = useCreateWorkspaceController({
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
  })
  const { workspace, isCloudSelected } = wsCtrl

  const isNoWorkspace = !isCloudSelected
    && ((workspace.kind === 'local' && !workspace.cwd) || (workspace.kind === 'mesh' && !workspace.cwd))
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
      if (hasHostPopover()) editorRef.current?.focus({ preventScroll: true })
      else textareaRef.current?.focus({ preventScroll: true })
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
  const effectivePendingReviewCount = uiReviewComments ? uiReviewComments.items.length : pendingReviewCommentCount
  const hasOutgoingContent = Boolean(
    draft.text.trim() || quotes.length > 0 || workspaceMentions.references.length > 0 || hasFiles || hasPathAttachments
      || effectivePendingReviewCount > 0,
  )
  const { bindings: shortcutBindings, hints: shortcutHints } = useConversationsComposerShortcuts()
  const composerIme = useImeCompositionGuard()
  const isSelectedMeshPeerOffline = Boolean(activeMeshPeer && !activeMeshPeer.available)
  const sendDisabled = busy || pending || !canCreateAndSend || !selectedModel || !runtimeMatched || !cwdValid
    || isSelectedMeshPeerOffline || !hasOutgoingContent || filesBlocked
  const handleComposerKeyDown = (
    e: ReactKeyboardEvent<HTMLTextAreaElement>,
    readSel?: () => { readonly start: number; readonly end: number },
  ) => {
    if (composerIme.isComposingKeyDown(e)) return
    if (workspaceMentions.handleComposerKeyDown(e, readSel) || composerSkills.handleComposerKeyDown(e)) return
    const action = resolveComposerIdleKeyAction(e, shortcutBindings, { canSubmit: !sendDisabled })
    if (action === 'submit') {
      e.preventDefault()
      onSend()
    } else if (action === 'prevent-empty-submit') {
      e.preventDefault()
    } else if (action === 'insert-newline') {
      e.preventDefault()
      applyComposerNewlineToEditor({
        event: e,
        text: draft.text,
        readSelection: readSel,
        editorRef,
        textareaRef,
        useEditor: hasHostPopover(),
        onChangeText: nextText => {
          createInlineQuotes.syncWithDraftText(nextText)
          onDraftChange({ ...draft, text: nextText })
        },
      })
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
            {...composerIme.boxProps}
            {...(filesController.dropZoneProps ?? {})}
          >
            <WorkspaceMentionOverlay t={t} controller={workspaceMentions} disabled={busy} />
            <ComposerSkillMenu t={t} controller={composerSkills} />
            <ComposerStagedAttachments t={t} controller={filesController} busy={busy} />
            <ComposerUiReviewBar t={t} binding={uiReviewComments} disabled={busy} />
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
                  {...composerIme.editorProps}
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
                  {...composerIme.textareaProps}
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
                  data-composer-note='true'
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
                          disabledReason={isCloudSelected || workspace.kind === 'ssh' || workspace.kind === 'mesh'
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
                  aria-keyshortcuts={canCreateAndSend && shortcutHints.ariaKeyShortcuts.send
                    ? shortcutHints.ariaKeyShortcuts.send
                    : undefined}
                  title={canCreateAndSend
                    ? (shortcutHints.labels.send
                      ? `${t('create.send')} (${shortcutHints.labels.send})`
                      : t('create.send'))
                    : t('capability.missing')}
                  onMouseDown={e => {
                    if (!sendDisabled) e.preventDefault()
                  }}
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
                      canUseLocalWorkspace={wsCtrl.canUseLocalWorkspace}
                      cloudOptions={wsCtrl.cloudOptions}
                      localDirectoryOptions={wsCtrl.localDirectoryOptions}
                      pairedSshOptions={wsCtrl.pairedSshOptions}
                      meshPeers={meshCatalog.peers}
                      activeMeshPeer={activeMeshPeer}
                      meshWorkspacesByNode={wsCtrl.meshWorkspacesByNode}
                      gitMetaByKey={wsCtrl.gitMetaByKey}
                      inlineNotice={wsCtrl.pickerInlineNotice}
                      onDismissInlineNotice={() => wsCtrl.setPickerInlineNotice('')}
                      customPathDraft={wsCtrl.customPathDraft}
                      onCustomPathDraftChange={wsCtrl.setCustomPathDraft}
                      workspaceBtnRef={workspaceBtnRef}
                      customPathInputRef={customPathInputRef}
                      onOpenWorkspacePicker={wsCtrl.openWorkspacePicker}
                      onClose={restore => {
                        wsCtrl.setPickerInlineNotice('')
                        closeMenu(restore)
                      }}
                      onClearWorkspace={wsCtrl.clearWorkspace}
                      onSelectCloudOption={wsCtrl.selectCloudOption}
                      onSelectLocalDirectory={wsCtrl.selectLocalDirectory}
                      onSelectPairedSshOption={wsCtrl.selectPairedSshOption}
                      onSelectMeshWorkspace={wsCtrl.selectMeshWorkspace}
                      onSwitchRemoteToLocal={group => void wsCtrl.handleSwitchRemoteToLocal(group)}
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
                      : workspace.kind === 'mesh'
                      ? (workspace.cwd ? 'remote' : 'none')
                      : workspace.kind === 'ssh' || workspace.kind === 'disconnected-remote'
                          || workspace.kind === 'invalid-remote'
                      ? 'remote'
                      : cwd.trim()
                      ? 'local'
                      : 'none',
                    explicitPath: workspace.kind === 'mesh'
                      ? (workspace.cwd || undefined)
                      : workspace.kind === 'ssh' || workspace.kind === 'disconnected-remote'
                      ? workspace.cwd
                      : (cwd.trim() || undefined),
                    explicitHost: workspace.kind === 'mesh' ? activeMeshPeer?.displayName : undefined,
                    explicitDisconnected: workspace.kind === 'disconnected-remote' || isSelectedMeshPeerOffline,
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
      <WorkspaceCloneDialog
        t={t}
        request={wsCtrl.pendingCloneRequest}
        defaultCloneDir={wsCtrl.effectiveDefaultCloneDir}
        onClose={() => wsCtrl.setPendingCloneRequest(null)}
        onCloned={wsCtrl.handleClonedToLocal}
      />
    </div>
  )
}
