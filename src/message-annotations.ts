import { type Draft, type DraftAnnotation, type DraftAnnotationTarget, normalizeSessionRef } from './session.js'

export const MAX_DRAFT_ANNOTATIONS = 20
export const MAX_ANNOTATION_NOTE_CHARS = 4_000
export const MAX_ANNOTATION_COMMENT_CHARS = 2_000
export const MAX_ANNOTATION_EXCERPT_CHARS = 800
const MAX_OCCURRENCE_CONTEXT_CHARS = 120
const MAX_OUTGOING_TEXT_CHARS = 24_000

/** Check UTF-16 well-formedness (no unpaired surrogates), compatible with ES2023 lib targets. */
export function isWellFormedUtf16(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0
      if (next < 0xdc00 || next > 0xdfff) return false
      i += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false
    }
  }
  return true
}

/** Slice up to `maxUnits` UTF-16 code units without splitting a trailing surrogate pair. */
export function sliceWellFormedUtf16(value: string, maxUnits: number): string {
  let end = Math.min(value.length, Math.max(0, maxUnits))
  while (end > 0) {
    const last = value.charCodeAt(end - 1)
    if (last >= 0xd800 && last <= 0xdbff) {
      end -= 1
      continue
    }
    break
  }
  return value.slice(0, end)
}

export type AnnotationNoteLabels = {
  readonly noteLabel: string
  readonly sessionLabel: string
  readonly messageLabel: string
  readonly originLabel: string
  readonly excerptLabel: string
  readonly userRoleLabel: string
  readonly assistantRoleLabel: string
}

/**
 * Validate and normalize an annotation target without silently truncating excerpts or falsifying offset ranges.
 * Rejects empty excerpts, excerpts over 800 characters, or inconsistent [startOffset..endOffset] spans.
 */
export function validateAnnotationTarget(
  target: DraftAnnotationTarget,
): { readonly ok: true; readonly target: DraftAnnotationTarget } | {
  readonly ok: false
  readonly reason: 'empty' | 'excerpt-too-long'
} {
  const excerpt = target.excerpt.replace(/\r\n/gu, '\n').trim()
  if (!excerpt) return { ok: false, reason: 'empty' }
  if (excerpt.length > MAX_ANNOTATION_EXCERPT_CHARS || !isWellFormedUtf16(excerpt)) {
    return { ok: false, reason: 'excerpt-too-long' }
  }
  const hasStart = target.startOffset !== undefined
  const hasEnd = target.endOffset !== undefined
  if (hasStart !== hasEnd) return { ok: false, reason: 'excerpt-too-long' }
  if (hasStart && hasEnd) {
    const start = target.startOffset!
    const end = target.endOffset!
    if (
      !Number.isInteger(start) || !Number.isInteger(end)
      || start < 0 || end < start || end - start !== excerpt.length
    ) {
      return { ok: false, reason: 'excerpt-too-long' }
    }
  }
  const hasOccIndex = target.occurrenceIndex !== undefined
  const hasOccCount = target.occurrenceCount !== undefined
  const validOccurrence = hasOccIndex && hasOccCount
    && Number.isInteger(target.occurrenceIndex) && Number.isInteger(target.occurrenceCount)
    && target.occurrenceIndex! >= 1 && target.occurrenceCount! >= target.occurrenceIndex!
    && target.occurrenceCount! <= 10_000
  const cleanOccurrenceContext = target.occurrenceContext?.replace(/\s+/gu, ' ').trim()
  const safeOccurrenceContext = cleanOccurrenceContext
      && cleanOccurrenceContext.length <= MAX_OCCURRENCE_CONTEXT_CHARS
      && isWellFormedUtf16(cleanOccurrenceContext)
    ? cleanOccurrenceContext
    : undefined
  return {
    ok: true,
    target: {
      sessionRef: normalizeSessionRef(target.sessionRef),
      turnId: target.turnId,
      itemId: target.itemId,
      role: target.role,
      excerpt,
      ...(target.originSummary ? { originSummary: sliceWellFormedUtf16(target.originSummary, 512) } : {}),
      ...(hasStart && hasEnd ? { startOffset: target.startOffset!, endOffset: target.endOffset! } : {}),
      ...(validOccurrence
        ? { occurrenceIndex: target.occurrenceIndex!, occurrenceCount: target.occurrenceCount! }
        : {}),
      ...(safeOccurrenceContext ? { occurrenceContext: safeOccurrenceContext } : {}),
    },
  }
}

/**
 * Build an honest annotation target from a whole message body: keeps the full body when within 800 chars,
 * or records a well-formed UTF-16 opening slice with trailing whitespace trimmed and synchronized [start..end] offsets.
 */
export function buildWholeMessageAnnotationTarget(input: {
  readonly sessionRef: DraftAnnotationTarget['sessionRef']
  readonly turnId: string
  readonly itemId: string
  readonly role: DraftAnnotationTarget['role']
  readonly body: string
  readonly originSummary?: string
}): DraftAnnotationTarget {
  const normalizedBody = input.body.replace(/\r\n/gu, '\n')
  const startOffset = normalizedBody.length - normalizedBody.trimStart().length
  const trimmed = normalizedBody.slice(startOffset).trimEnd()
  if (trimmed.length <= MAX_ANNOTATION_EXCERPT_CHARS) {
    return {
      sessionRef: normalizeSessionRef(input.sessionRef),
      turnId: input.turnId,
      itemId: input.itemId,
      role: input.role,
      excerpt: trimmed,
      ...(input.originSummary ? { originSummary: input.originSummary } : {}),
    }
  }
  const slice = sliceWellFormedUtf16(trimmed, MAX_ANNOTATION_EXCERPT_CHARS).trimEnd()
  return {
    sessionRef: normalizeSessionRef(input.sessionRef),
    turnId: input.turnId,
    itemId: input.itemId,
    role: input.role,
    excerpt: slice,
    startOffset,
    endOffset: startOffset + slice.length,
    ...(input.originSummary ? { originSummary: input.originSummary } : {}),
  }
}

export function sameAnnotationTarget(
  a: DraftAnnotationTarget | undefined,
  b: DraftAnnotationTarget | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.sessionRef.providerId === b.sessionRef.providerId
    && a.sessionRef.remoteSessionId === b.sessionRef.remoteSessionId
    && a.turnId === b.turnId
    && a.itemId === b.itemId
    && a.role === b.role
    && a.excerpt === b.excerpt
    && a.originSummary === b.originSummary
    && a.startOffset === b.startOffset
    && a.endOffset === b.endOffset
    && a.occurrenceIndex === b.occurrenceIndex
    && a.occurrenceCount === b.occurrenceCount
    && a.occurrenceContext === b.occurrenceContext
}

export function sameAnnotation(a: DraftAnnotation, b: DraftAnnotation): boolean {
  return a.id === b.id && a.comment === b.comment && sameAnnotationTarget(a.target, b.target)
}

export function sameAnnotations(a: readonly DraftAnnotation[], b: readonly DraftAnnotation[]): boolean {
  return a.length === b.length && a.every((item, idx) => sameAnnotation(item, b[idx]!))
}

function formatAnnotationTargetLines(target: DraftAnnotationTarget, labels: AnnotationNoteLabels): string[] {
  const cleanExcerpt = target.excerpt.replace(/\r\n/gu, '\n').trim()
  const locationParts: string[] = []
  if (target.startOffset !== undefined && target.endOffset !== undefined) {
    locationParts.push(`[${target.startOffset}..${target.endOffset}]`)
  } else {
    if (target.occurrenceIndex !== undefined && target.occurrenceCount !== undefined) {
      locationParts.push(`#${target.occurrenceIndex}/${target.occurrenceCount}`)
    }
    if (target.occurrenceContext) locationParts.push(target.occurrenceContext)
  }
  const locationSuffix = locationParts.length > 0 ? ` ${locationParts.join(' · ')}` : ''
  const roleLabel = target.role === 'user-message' ? labels.userRoleLabel : labels.assistantRoleLabel
  return [
    `${labels.sessionLabel}: ${target.sessionRef.providerId}/${target.sessionRef.remoteSessionId}`,
    `${labels.messageLabel}: ${roleLabel} (${target.turnId} / ${target.itemId}${locationSuffix})`,
    ...(target.originSummary ? [`${labels.originLabel}: ${target.originSummary}`] : []),
    `${labels.excerptLabel}:`,
    ...cleanExcerpt.split('\n').map(line => (line ? `> ${line}` : '>')),
  ]
}

export function formatSingleAnnotation(annotation: DraftAnnotation, labels: AnnotationNoteLabels): string {
  const cleanComment = annotation.comment.replace(/\r\n/gu, '\n').trim()
  if (!annotation.target) return cleanComment
  const header = formatAnnotationTargetLines(annotation.target, labels).join('\n')
  return cleanComment ? `${header}\n\n${cleanComment}` : header
}

export function formatAnnotationsNote(input: {
  readonly annotations: readonly DraftAnnotation[]
  readonly standaloneNote?: string
  readonly labels: AnnotationNoteLabels
}): string {
  const sections: string[] = []
  const legacyNote = (input.standaloneNote ?? '').replace(/\r\n/gu, '\n').trim()
  if (legacyNote) sections.push(legacyNote)
  for (const annotation of input.annotations) {
    const formatted = formatSingleAnnotation(annotation, input.labels)
    if (formatted) sections.push(formatted)
  }
  return sections.join('\n\n---\n\n')
}

export type AnnotationMutationResult =
  | { readonly ok: true; readonly annotations: readonly DraftAnnotation[]; readonly item?: DraftAnnotation }
  | { readonly ok: false; readonly reason: 'empty' | 'not-found' | 'limit-count' | 'limit-length' | 'excerpt-too-long' }

export function addDraftAnnotation(input: {
  readonly annotations: readonly DraftAnnotation[]
  readonly comment: string
  readonly target?: DraftAnnotationTarget
  readonly standaloneNote?: string
  readonly labels: AnnotationNoteLabels
  readonly id?: string
}): AnnotationMutationResult {
  const cleanComment = input.comment.replace(/\r\n/gu, '\n').trim()
  if (!cleanComment) return { ok: false, reason: 'empty' }
  if (cleanComment.length > MAX_ANNOTATION_COMMENT_CHARS) return { ok: false, reason: 'limit-length' }
  if (input.annotations.length >= MAX_DRAFT_ANNOTATIONS) return { ok: false, reason: 'limit-count' }
  let validatedTarget: DraftAnnotationTarget | undefined
  if (input.target) {
    const targetCheck = validateAnnotationTarget(input.target)
    if (!targetCheck.ok) return { ok: false, reason: targetCheck.reason }
    validatedTarget = targetCheck.target
  }
  const created: DraftAnnotation = {
    id: input.id ?? crypto.randomUUID(),
    comment: cleanComment,
    ...(validatedTarget ? { target: validatedTarget } : {}),
  }
  const next = [...input.annotations, created]
  const serialized = formatAnnotationsNote({
    annotations: next,
    standaloneNote: input.standaloneNote,
    labels: input.labels,
  })
  if (serialized.length > MAX_ANNOTATION_NOTE_CHARS) {
    return { ok: false, reason: 'limit-length' }
  }
  return { ok: true, annotations: next, item: created }
}

export function updateDraftAnnotation(input: {
  readonly annotations: readonly DraftAnnotation[]
  readonly id: string
  readonly comment: string
  readonly standaloneNote?: string
  readonly labels: AnnotationNoteLabels
}): AnnotationMutationResult {
  const index = input.annotations.findIndex(item => item.id === input.id)
  if (index < 0) return { ok: false, reason: 'not-found' }
  const cleanComment = input.comment.replace(/\r\n/gu, '\n').trim()
  if (!cleanComment) return { ok: false, reason: 'empty' }
  if (cleanComment.length > MAX_ANNOTATION_COMMENT_CHARS) return { ok: false, reason: 'limit-length' }
  const existing = input.annotations[index]!
  const updated: DraftAnnotation = { ...existing, comment: cleanComment }
  const next = input.annotations.map((item, idx) => (idx === index ? updated : item))
  const serialized = formatAnnotationsNote({
    annotations: next,
    standaloneNote: input.standaloneNote,
    labels: input.labels,
  })
  if (serialized.length > MAX_ANNOTATION_NOTE_CHARS) {
    return { ok: false, reason: 'limit-length' }
  }
  return { ok: true, annotations: next, item: updated }
}

export function removeDraftAnnotation(
  annotations: readonly DraftAnnotation[],
  id: string,
): readonly DraftAnnotation[] {
  return annotations.filter(item => item.id !== id)
}

export type OutgoingAnnotationComposition =
  | { readonly ok: true; readonly source: Draft }
  | { readonly ok: false; readonly reason: 'note-too-long' | 'excerpt-too-long' }

/**
 * Compose the outgoing draft carrying all retained annotations and exact source references once each,
 * without modifying the user's main draft text or attachments.
 */
export function composeOutgoingDraftWithAnnotations(input: {
  readonly draft: Draft
  readonly annotations: readonly DraftAnnotation[]
  readonly hasFiles: boolean
  readonly labels: AnnotationNoteLabels
}): OutgoingAnnotationComposition {
  const { draft, annotations, hasFiles, labels } = input
  if (annotations.length === 0) {
    const resolvedNote = draft.note
    return {
      ok: true,
      source: {
        text: draft.text,
        note: resolvedNote,
        ...(resolvedNote ? { noteLabel: draft.noteLabel ?? labels.noteLabel } : {}),
      },
    }
  }

  const validated: DraftAnnotation[] = []
  for (const annotation of annotations) {
    if (!annotation.target) {
      validated.push(annotation)
      continue
    }
    const targetCheck = validateAnnotationTarget(annotation.target)
    if (!targetCheck.ok) return { ok: false, reason: 'excerpt-too-long' }
    validated.push({ ...annotation, target: targetCheck.target })
  }

  const hasMainText = draft.text.trim().length > 0
  if (hasMainText || hasFiles) {
    const resolvedNote = formatAnnotationsNote({
      annotations: validated,
      standaloneNote: draft.note,
      labels,
    })
    if (resolvedNote.length > MAX_ANNOTATION_NOTE_CHARS) {
      return { ok: false, reason: 'note-too-long' }
    }
    return {
      ok: true,
      source: {
        text: draft.text,
        note: resolvedNote,
        ...(resolvedNote ? { noteLabel: labels.noteLabel } : {}),
      },
    }
  }

  const legacyNote = draft.note.replace(/\r\n/gu, '\n').trim()
  const only = validated.length === 1 ? validated[0] : undefined
  const onlyTarget = only?.target
  if (only && onlyTarget && !legacyNote) {
    const resolvedNote = formatAnnotationTargetLines(onlyTarget, labels).join('\n')
    if (resolvedNote.length > MAX_ANNOTATION_NOTE_CHARS) {
      return { ok: false, reason: 'note-too-long' }
    }
    return {
      ok: true,
      source: {
        text: only.comment.trim(),
        note: resolvedNote,
        ...(resolvedNote ? { noteLabel: labels.noteLabel } : {}),
      },
    }
  }

  if (validated.every(item => !item.target) && !legacyNote) {
    const resolvedText = validated.map(item => item.comment.trim()).filter(Boolean).join('\n\n')
    if (resolvedText.length > MAX_OUTGOING_TEXT_CHARS) {
      return { ok: false, reason: 'note-too-long' }
    }
    return {
      ok: true,
      source: {
        text: resolvedText,
        note: '',
      },
    }
  }

  // No main text and no files with multiple or mixed annotations: serialize each annotation once into text.
  const annotationBody = formatAnnotationsNote({
    annotations: validated,
    labels,
  })
  const resolvedText = `[${labels.noteLabel}]\n${annotationBody}`
  if (resolvedText.length > MAX_OUTGOING_TEXT_CHARS || legacyNote.length > MAX_ANNOTATION_NOTE_CHARS) {
    return { ok: false, reason: 'note-too-long' }
  }
  return {
    ok: true,
    source: {
      text: resolvedText,
      note: legacyNote,
      ...(legacyNote ? { noteLabel: draft.noteLabel ?? labels.noteLabel } : {}),
    },
  }
}
