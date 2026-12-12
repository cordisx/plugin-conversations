import type { ResolvedActivityDisplayState } from './history-activity.js'
import { extractShellFlagValue, parseChannelCliCommand } from './tool-presentation-shell.js'
import {
  asRecord,
  enrichChannelPresentationWithSession,
  extractTimestampIsoFromReceipt,
  nonEmptyString,
  normalizeOptions,
  normalizeTarget,
  normalizeTargetItem,
  preserveBodyString,
  sanitizeMetaRecord,
  type SessionChannelFallbackContext,
  TOOL_PRESENTATION_CONTRACT_V1,
  type ToolPresentationBatchItem,
  type ToolPresentationBatchSummary,
  type ToolPresentationChannel,
  type ToolPresentationStatus,
  type ToolPresentationTarget,
  type ToolPresentationTargetItem,
  type ToolPresentationV1,
} from './tool-presentation.js'

export { extractShellFlagValue }

function flattenRichtextNode(node: unknown, depth = 0): string {
  if (depth > 6 || node === null || node === undefined) return ''
  if (typeof node === 'string') return node
  if (Array.isArray(node)) {
    return node.map(item => flattenRichtextNode(item, depth + 1)).filter(Boolean).join('')
  }
  const rec = asRecord(node)
  if (!rec) return ''
  const parts: string[] = []
  const text = typeof rec.text === 'string' ? rec.text : undefined
  const label = typeof rec.label === 'string' ? rec.label : undefined
  const alt = typeof rec.alt === 'string' ? rec.alt : undefined
  const title = typeof rec.title === 'string' ? rec.title : undefined
  if (text) parts.push(text)
  else if (label) parts.push(label)
  else if (title) parts.push(title)
  else if (alt) parts.push(alt)
  for (const childKey of ['children', 'spans', 'elements', 'items', 'blocks', 'paragraphs'] as const) {
    const child = rec[childKey]
    if (Array.isArray(child) && child.length > 0) {
      const sep = childKey === 'blocks' || childKey === 'paragraphs' || childKey === 'items' ? '\n' : ''
      const nested = child.map(entry => flattenRichtextNode(entry, depth + 1)).filter(Boolean).join(sep)
      if (nested) parts.push(nested)
    }
  }
  return parts.join('')
}

/** Flatten plain text, richtext blocks, card title+body, or media summary from an outbound Channel payload. */
export function flattenChannelContent(rawContent: unknown): string | undefined {
  if (typeof rawContent === 'string') return preserveBodyString(rawContent)
  const content = asRecord(rawContent)
  if (!content) return undefined

  const directText = preserveBodyString(content.text)
    ?? preserveBodyString(content.markdown)
    ?? preserveBodyString(content.body)
  const contentType = nonEmptyString(content.type, 40)?.toLowerCase()

  if (contentType === 'card') {
    const title = nonEmptyString(content.title, 200)
    const subtitle = nonEmptyString(content.subtitle, 200)
    const bodyText = directText
      ?? (Array.isArray(content.blocks)
        ? preserveBodyString(content.blocks.map(b => flattenRichtextNode(b)).filter(Boolean).join('\n'))
        : undefined)
      ?? (Array.isArray(content.elements)
        ? preserveBodyString(content.elements.map(e => flattenRichtextNode(e)).filter(Boolean).join('\n'))
        : undefined)
    const sections = [
      title ? (bodyText || subtitle ? `**${title}**` : title) : undefined,
      subtitle,
      bodyText,
    ].filter((part): part is string => Boolean(part))
    if (sections.length > 0) return preserveBodyString(sections.join('\n'))
  }

  if (Array.isArray(content.blocks) && content.blocks.length > 0) {
    const joined = content.blocks
      .map(block => flattenRichtextNode(block))
      .filter(line => line.trim().length > 0)
      .join('\n')
    const cleaned = preserveBodyString(joined)
    if (cleaned) return cleaned
  }

  if (Array.isArray(content.paragraphs) && content.paragraphs.length > 0) {
    const joined = content.paragraphs
      .map(para => flattenRichtextNode(para))
      .filter(line => line.trim().length > 0)
      .join('\n')
    const cleaned = preserveBodyString(joined)
    if (cleaned) return cleaned
  }

  if (directText) return directText

  const caption = preserveBodyString(content.caption)
  const fileName = nonEmptyString(content.fileName ?? content.filename ?? content.name, 160)
  if (caption) return caption
  if (contentType === 'image') return fileName ? `[图片: ${fileName}]` : '[图片]'
  if (contentType === 'file') return fileName ? `[文件: ${fileName}]` : '[文件]'
  if (contentType === 'audio') return fileName ? `[语音: ${fileName}]` : '[语音]'
  if (contentType === 'video') return fileName ? `[视频: ${fileName}]` : '[视频]'
  return undefined
}

function extractOutwardTextFromPayload(
  inputObj: Record<string, unknown> | undefined,
  outputObj: Record<string, unknown> | undefined,
  flags: Readonly<Record<string, string>>,
): string | undefined {
  const fromInput = preserveBodyString(inputObj?.text)
    ?? preserveBodyString(inputObj?.body)
    ?? preserveBodyString(inputObj?.message)
    ?? preserveBodyString(inputObj?.question)
    ?? preserveBodyString(inputObj?.prompt)
    ?? preserveBodyString(inputObj?.markdown)
    ?? flattenChannelContent(inputObj?.content)
    ?? preserveBodyString(flags.text)
    ?? preserveBodyString(flags.message)
    ?? preserveBodyString(flags.prompt)
  if (fromInput) return fromInput
  return preserveBodyString(outputObj?.text)
    ?? preserveBodyString(outputObj?.body)
    ?? flattenChannelContent(outputObj?.content)
}

function inferChannelFromCli(
  flags: Readonly<Record<string, string>>,
  inputObj: Record<string, unknown> | undefined,
  outputObj: Record<string, unknown> | undefined,
): ToolPresentationChannel | undefined {
  const receipt = asRecord(outputObj?.receipt)
  const receiptTarget = asRecord(receipt?.target)
  const outSource = asRecord(outputObj?.source) ?? asRecord(outputObj?.channel)
  const inAccount = asRecord(inputObj?.account)
  const inTarget = asRecord(inputObj?.target)
  const firstBatchItem = Array.isArray(inputObj?.items)
    ? asRecord(inputObj.items[0])
    : Array.isArray(inputObj?.targets)
    ? asRecord(inputObj.targets[0])
    : undefined
  const firstBatchAccount = asRecord(firstBatchItem?.account)

  const rawAdapter = nonEmptyString(outSource?.adapterId, 80)
    ?? nonEmptyString(receiptTarget?.adapterId, 80)
    ?? nonEmptyString(outputObj?.adapterId, 80)
    ?? nonEmptyString(inAccount?.adapterId, 80)
    ?? nonEmptyString(inTarget?.adapterId, 80)
    ?? nonEmptyString(inputObj?.adapterId, 80)
    ?? nonEmptyString(firstBatchAccount?.adapterId, 80)
    ?? nonEmptyString(firstBatchItem?.adapterId, 80)
    ?? nonEmptyString(flags.adapter, 80)
    ?? nonEmptyString(flags.binding, 80)
  const rawPlatform = nonEmptyString(outSource?.platform, 80)
    ?? nonEmptyString(outputObj?.platform, 80)
    ?? nonEmptyString(inAccount?.platform, 80)
    ?? nonEmptyString(inputObj?.platform, 80)
    ?? nonEmptyString(flags.platform, 80)
  const accountId = nonEmptyString(outSource?.accountId, 120)
    ?? nonEmptyString(receiptTarget?.accountId, 120)
    ?? nonEmptyString(outputObj?.accountId, 120)
    ?? nonEmptyString(inAccount?.accountId, 120)
    ?? nonEmptyString(firstBatchAccount?.accountId, 120)
  const accountLabel = nonEmptyString(outSource?.accountLabel ?? outSource?.accountName, 120)
    ?? nonEmptyString(inAccount?.accountLabel ?? inAccount?.label ?? inAccount?.name, 120)

  const lower = (rawAdapter ?? rawPlatform ?? '').toLowerCase()
  if (lower.includes('feishu')) {
    return {
      adapterId: 'feishu',
      platform: rawPlatform ?? '飞书',
      ...(accountId ? { accountId } : {}),
      ...(accountLabel ? { accountLabel } : {}),
    }
  }
  if (lower.includes('lark')) {
    return {
      adapterId: 'lark',
      platform: rawPlatform ?? 'Lark',
      ...(accountId ? { accountId } : {}),
      ...(accountLabel ? { accountLabel } : {}),
    }
  }
  if (rawAdapter || rawPlatform) {
    return {
      adapterId: rawAdapter ?? rawPlatform!.toLowerCase(),
      ...(rawPlatform ? { platform: rawPlatform } : {}),
      ...(accountId ? { accountId } : {}),
      ...(accountLabel ? { accountLabel } : {}),
    }
  }

  const targetId = nonEmptyString(receiptTarget?.conversationId, 160)
    ?? nonEmptyString(inTarget?.conversationId, 160)
    ?? nonEmptyString(inTarget?.id, 160)
    ?? nonEmptyString(inputObj?.conversationId, 160)
    ?? nonEmptyString(receipt?.externalMessageId, 160)
    ?? nonEmptyString(outputObj?.externalMessageId, 160)
    ?? nonEmptyString(outputObj?.conversationId, 160)
  if (targetId && /^(?:oc|om|ou)_/u.test(targetId)) {
    return {
      adapterId: 'feishu',
      platform: '飞书',
      ...(accountId ? { accountId } : {}),
      ...(accountLabel ? { accountLabel } : {}),
    }
  }
  return undefined
}

function resolveChannelCliStatus(
  state: ResolvedActivityDisplayState | undefined,
  exitCode: number | undefined,
  outputObj: Record<string, unknown> | undefined,
): ToolPresentationStatus {
  if (state === 'in-progress') return 'sending'
  if (state === 'declined') return 'declined'
  if (state === 'failed' || (exitCode !== undefined && exitCode !== 0)) return 'failed'
  if (outputObj) {
    const receipt = asRecord(outputObj.receipt)
    if (outputObj.ok === false || outputObj.error || outputObj.status === 'failed' || outputObj.status === 'rejected') {
      return 'failed'
    }
    const deliveryState = typeof outputObj.deliveryState === 'string'
      ? outputObj.deliveryState.toLowerCase()
      : typeof receipt?.state === 'string'
      ? receipt.state.toLowerCase()
      : typeof outputObj.status === 'string'
      ? outputObj.status.toLowerCase()
      : undefined
    if (deliveryState === 'partial') return 'partial'
    if (deliveryState === 'queued') return 'queued'
    if (deliveryState === 'pending') return 'pending'
    if (deliveryState === 'delivered') return 'delivered'
    if (deliveryState === 'sent' || deliveryState === 'ok' || outputObj.ok === true) return 'sent'
  }
  return state === 'completed' ? 'sent' : 'pending'
}

function extractTargetFromCli(
  inputObj: Record<string, unknown> | undefined,
  outputObj: Record<string, unknown> | undefined,
  flags: Readonly<Record<string, string>>,
): ToolPresentationTarget | undefined {
  const receipt = asRecord(outputObj?.receipt)
  const receiptTarget = asRecord(receipt?.target)
  const outTarget = normalizeTarget(outputObj?.target)
  if (outTarget) return outTarget
  const inTarget = normalizeTarget(inputObj?.target)
  if (inTarget) {
    if (typeof inTarget === 'object' && receiptTarget) {
      const conversationId = inTarget.conversationId ?? nonEmptyString(receiptTarget.conversationId, 160)
      const kind = inTarget.kind ?? nonEmptyString(receiptTarget.kind, 40)
      const threadId = inTarget.threadId ?? nonEmptyString(receiptTarget.threadId, 160)
      const replyMode = inTarget.replyMode ?? nonEmptyString(receiptTarget.semantics, 40)
      return {
        ...inTarget,
        ...(conversationId ? { conversationId } : {}),
        ...(kind ? { kind } : {}),
        ...(threadId ? { threadId } : {}),
        ...(replyMode ? { replyMode } : {}),
      }
    }
    return inTarget
  }
  if (receiptTarget) {
    const normalized = normalizeTarget({
      id: receiptTarget.conversationId ?? receiptTarget.id,
      conversationId: receiptTarget.conversationId,
      kind: receiptTarget.kind,
      threadId: receiptTarget.threadId,
      replyMode: receiptTarget.semantics ?? receiptTarget.replyMode,
    })
    if (normalized) return normalized
  }

  if (Array.isArray(inputObj?.targets) && inputObj.targets.length > 0) {
    const normalizedTargets = inputObj.targets
      .map(entry => {
        if (typeof entry === 'string') return { label: entry }
        const rec = asRecord(entry)
        return rec ? normalizeTargetItem(rec) : undefined
      })
      .filter((item): item is ToolPresentationTargetItem => Boolean(item))
    if (normalizedTargets.length > 0) {
      return { count: normalizedTargets.length, targets: normalizedTargets }
    }
  }

  const label = nonEmptyString(inputObj?.recipientName, 160)
    ?? nonEmptyString(inputObj?.conversationName, 160)
    ?? nonEmptyString(outputObj?.conversationName, 160)
    ?? nonEmptyString(flags.target, 160)
    ?? nonEmptyString(flags.conversation, 160)
  const conversationId = nonEmptyString(inputObj?.conversationId, 160)
    ?? nonEmptyString(outputObj?.conversationId, 160)
  const replyMode = nonEmptyString(inputObj?.replyMode, 40)
    ?? nonEmptyString(outputObj?.replyMode, 40)
    ?? nonEmptyString(flags['reply-mode'], 40)
  if (label || conversationId || replyMode) {
    return {
      ...(label ? { label } : {}),
      ...(conversationId ? { conversationId } : {}),
      ...(replyMode ? { replyMode } : {}),
    }
  }
  return undefined
}

function normalizeBatchItemStatus(
  rawState: string | undefined,
  ok: unknown,
  hasError: boolean,
  hasExternalId: boolean,
  fallbackStatus: ToolPresentationStatus,
): ToolPresentationStatus {
  if (hasError || ok === false || rawState === 'failed' || rawState === 'rejected') return 'failed'
  if (rawState === 'queued') return 'queued'
  if (rawState === 'pending') return 'pending'
  if (rawState === 'delivered') return 'delivered'
  if (rawState === 'sent' || ok === true || hasExternalId) return 'sent'
  if (fallbackStatus === 'sending') return 'sending'
  return fallbackStatus
}

function buildSendManyBatch(
  inputObj: Record<string, unknown> | undefined,
  outputObj: Record<string, unknown> | undefined,
  fallbackStatus: ToolPresentationStatus,
  fallbackChannel: ToolPresentationChannel | undefined,
): {
  readonly batch?: ToolPresentationBatchSummary
  readonly items?: readonly ToolPresentationBatchItem[]
  readonly target?: ToolPresentationTarget
  readonly status: ToolPresentationStatus
} {
  const inputList = Array.isArray(inputObj?.items)
    ? inputObj.items
    : Array.isArray(inputObj?.messages)
    ? inputObj.messages
    : Array.isArray(inputObj?.targets)
    ? inputObj.targets
    : undefined
  const outputResults = Array.isArray(outputObj?.results)
    ? outputObj.results
    : Array.isArray(outputObj?.receipts)
    ? outputObj.receipts
    : undefined
  const count = Math.max(inputList?.length ?? 0, outputResults?.length ?? 0)
  if (count === 0) return { status: fallbackStatus }

  const sharedBody = flattenChannelContent(inputObj?.content)
    ?? preserveBodyString(inputObj?.text)
    ?? preserveBodyString(inputObj?.body)
    ?? preserveBodyString(inputObj?.message)

  const items: ToolPresentationBatchItem[] = []
  const legacyTargets: ToolPresentationTargetItem[] = []

  for (let i = 0; i < count; i += 1) {
    const rawIn = inputList?.[i]
    const inp = asRecord(rawIn)
    const inpTarget = asRecord(inp?.target)
    const inpAccount = asRecord(inp?.account)
    const out = asRecord(outputResults?.[i])
    const outReceipt = asRecord(out?.receipt)
    const outTarget = asRecord(out?.target) ?? asRecord(outReceipt?.target)

    const id = nonEmptyString(outTarget?.conversationId ?? outTarget?.id ?? out?.targetId ?? out?.conversationId, 160)
      ?? nonEmptyString(inpTarget?.conversationId ?? inpTarget?.id ?? inp?.conversationId ?? inp?.id, 160)
    const label = nonEmptyString(outTarget?.label ?? outTarget?.name ?? out?.label ?? out?.conversationName, 160)
      ?? nonEmptyString(inpTarget?.label ?? inpTarget?.name ?? inp?.label ?? inp?.name ?? inp?.conversationName, 160)
      ?? (typeof rawIn === 'string' ? nonEmptyString(rawIn, 160) : undefined)
    const kind = nonEmptyString(outTarget?.kind ?? inpTarget?.kind ?? inp?.kind, 40)
    const replyMode = nonEmptyString(
      outTarget?.replyMode ?? outTarget?.semantics ?? inpTarget?.replyMode ?? inp?.replyMode,
      40,
    )
    const replyTo = nonEmptyString(inpTarget?.replyTo ?? inp?.replyTo, 160)

    const itemAdapter = nonEmptyString(
      outTarget?.adapterId ?? out?.adapterId ?? inpAccount?.adapterId ?? inpTarget?.adapterId ?? inp?.adapterId,
      80,
    ) ?? fallbackChannel?.adapterId
    const itemPlatform = nonEmptyString(out?.platform ?? inpAccount?.platform ?? inp?.platform, 80)
      ?? (itemAdapter === fallbackChannel?.adapterId ? fallbackChannel?.platform : undefined)
    const itemAccountId = nonEmptyString(outTarget?.accountId ?? inpAccount?.accountId, 120)
      ?? (itemAdapter === fallbackChannel?.adapterId ? fallbackChannel?.accountId : undefined)
    const itemAccountLabel = nonEmptyString(inpAccount?.accountLabel ?? inpAccount?.label ?? inpAccount?.name, 120)
      ?? (itemAccountId === fallbackChannel?.accountId ? fallbackChannel?.accountLabel : undefined)

    const itemBody = flattenChannelContent(inp?.content)
      ?? preserveBodyString(inp?.text)
      ?? preserveBodyString(inp?.body)
      ?? preserveBodyString(inp?.message)
      ?? sharedBody
    const externalMessageId = nonEmptyString(out?.externalMessageId ?? outReceipt?.externalMessageId, 160)
    const code = nonEmptyString(out?.code, 80)
    const errObj = asRecord(out?.error)
    const error = nonEmptyString(out?.error, 240)
      ?? nonEmptyString(errObj?.message, 240)
      ?? (out?.ok === false ? nonEmptyString(out?.message, 240) ?? code : undefined)
    const rawState = nonEmptyString(out?.deliveryState ?? outReceipt?.state ?? out?.status, 40)?.toLowerCase()
    const itemStatus = normalizeBatchItemStatus(
      rawState,
      out?.ok,
      Boolean(error),
      Boolean(externalMessageId),
      fallbackStatus,
    )

    const targetObj = id || label || kind || replyMode || replyTo
      ? {
        ...(id ? { id } : {}),
        ...(label ? { label } : {}),
        ...(kind ? { kind } : {}),
        ...(replyMode ? { replyMode } : {}),
        ...(replyTo ? { replyTo } : {}),
      }
      : undefined
    const channelObj = itemAdapter
      ? {
        adapterId: itemAdapter,
        ...(itemPlatform ? { platform: itemPlatform } : {}),
        ...(itemAccountId ? { accountId: itemAccountId } : {}),
        ...(itemAccountLabel ? { accountLabel: itemAccountLabel } : {}),
      }
      : undefined

    items.push({
      ...(targetObj ? { target: targetObj } : {}),
      ...(channelObj ? { channel: channelObj } : {}),
      ...(itemBody ? { body: itemBody } : {}),
      status: itemStatus,
      ...(externalMessageId ? { externalMessageId } : {}),
      ...(code ? { code } : {}),
      ...(error ? { error } : {}),
    })
    if (targetObj) legacyTargets.push(targetObj)
  }

  let sentCount = 0
  let queuedCount = 0
  let pendingCount = 0
  let failedCount = 0
  for (const item of items) {
    if (item.status === 'sent' || item.status === 'delivered' || item.status === 'completed') sentCount += 1
    else if (item.status === 'queued') queuedCount += 1
    else if (item.status === 'failed' || item.status === 'declined') failedCount += 1
    else pendingCount += 1
  }
  const totalCount = items.length
  const batch: ToolPresentationBatchSummary = {
    totalCount,
    sentCount,
    ...(queuedCount > 0 ? { queuedCount } : {}),
    ...(pendingCount > 0 ? { pendingCount } : {}),
    failedCount,
  }
  const aggregateStatus: ToolPresentationStatus = fallbackStatus === 'sending'
    ? 'sending'
    : sentCount > 0 && failedCount > 0
    ? 'partial'
    : failedCount === totalCount
    ? 'failed'
    : sentCount === totalCount
    ? 'delivered'
    : queuedCount > 0 && sentCount === 0 && failedCount === 0
    ? 'queued'
    : fallbackStatus

  return {
    batch,
    items,
    target: {
      count: totalCount,
      ...(legacyTargets.length > 0 ? { targets: legacyTargets.slice(0, 20) } : {}),
    },
    status: aggregateStatus,
  }
}

/**
 * Built-in low-priority recognizer for CordisX Channel CLI calls
 * (`cli.js channel send|send-many|ask|reaction` / `cordisx channel ...`).
 */
export function recognizeBuiltInChannelCliPresentation(input: {
  readonly commandLine?: string
  readonly argsText?: string
  readonly stdinText?: string
  readonly parsedOutputJson?: unknown
  readonly state: ResolvedActivityDisplayState | undefined
  readonly exitCode?: number
  readonly itemTimestamp?: string
  readonly sessionChannel?: SessionChannelFallbackContext
}): ToolPresentationV1 | undefined {
  const commandSource = input.commandLine ?? input.argsText
  if (!commandSource) return undefined
  const parsed = parseChannelCliCommand(commandSource, input.stdinText)
  if (!parsed) return undefined

  const { action, flags, inputObj } = parsed
  const outputObj = asRecord(input.parsedOutputJson)
  const receipt = asRecord(outputObj?.receipt)
  const channel = inferChannelFromCli(flags, inputObj, outputObj)
  const status = resolveChannelCliStatus(input.state, input.exitCode, outputObj)
  const sentAt = extractTimestampIsoFromReceipt(outputObj) ?? input.itemTimestamp

  const contentRec = asRecord(inputObj?.content)
  const safeMeta = sanitizeMetaRecord({
    operationId: outputObj?.operationId ?? inputObj?.operationId,
    externalMessageId: receipt?.externalMessageId ?? outputObj?.externalMessageId ?? outputObj?.messageId,
    externalMessageIds: outputObj?.externalMessageIds,
    deliveryState: outputObj?.deliveryState ?? receipt?.state,
    contentType: contentRec?.type ?? inputObj?.contentType ?? outputObj?.contentType ?? receipt?.effectiveType,
    presentation: inputObj?.presentation ?? outputObj?.presentation,
    code: outputObj?.code,
  })

  if (action === 'reaction') {
    const emoji = nonEmptyString(
      inputObj?.emojiType ?? inputObj?.emoji ?? outputObj?.emojiType ?? flags.emoji ?? flags['emoji-type'],
      60,
    )
    const reactAction = nonEmptyString(inputObj?.action ?? outputObj?.action ?? flags.action, 20) ?? 'add'
    const summary = emoji
      ? `${reactAction === 'remove' ? '-' : '+'} ${emoji}`
      : undefined
    return enrichChannelPresentationWithSession({
      contract: TOOL_PRESENTATION_CONTRACT_V1,
      placement: 'step-summary',
      type: 'channel.reaction',
      ...(channel ? { channel } : {}),
      ...(summary ? { summary } : {}),
      ...(sentAt ? { sentAt } : {}),
      status,
      ...(safeMeta ? { meta: safeMeta } : {}),
    }, input.sessionChannel)
  }

  const body = extractOutwardTextFromPayload(inputObj, outputObj, flags)
  const options = action === 'ask'
    ? normalizeOptions(inputObj?.options ?? inputObj?.choices ?? outputObj?.options)
    : undefined

  if (action === 'send-many') {
    const batchData = buildSendManyBatch(inputObj, outputObj, status, channel)
    return enrichChannelPresentationWithSession({
      contract: TOOL_PRESENTATION_CONTRACT_V1,
      placement: 'promoted-message',
      type: 'channel.send-many',
      ...(channel ? { channel } : {}),
      ...(batchData.target ? { target: batchData.target } : {}),
      ...(body ? { body } : {}),
      ...(sentAt ? { sentAt } : {}),
      ...(batchData.batch ? { batch: batchData.batch } : {}),
      ...(batchData.items ? { items: batchData.items } : {}),
      status: batchData.status,
      ...(safeMeta ? { meta: safeMeta } : {}),
    }, input.sessionChannel)
  }

  const target = extractTargetFromCli(inputObj, outputObj, flags)
  const type = action === 'ask' ? 'channel.ask' : 'channel.send'

  return enrichChannelPresentationWithSession({
    contract: TOOL_PRESENTATION_CONTRACT_V1,
    placement: 'promoted-message',
    type,
    ...(channel ? { channel } : {}),
    ...(target !== undefined ? { target } : {}),
    ...(body ? { body } : {}),
    ...(options ? { options } : {}),
    ...(sentAt ? { sentAt } : {}),
    status,
    ...(safeMeta ? { meta: safeMeta } : {}),
  }, input.sessionChannel)
}
