import type { CordisXSessionProjection, CordisXSessionSummary } from 'cordisx/contracts'
import { useEffect, useRef, useState } from 'cordisx/react'
import {
  buildWorkspaceBadgeTooltip,
  type ComposerWorkspaceKind,
  resolveComposerWorkspace,
  type ResolveComposerWorkspaceInput,
  type ResolvedComposerWorkspace,
} from './composer-workspace.js'
import type { Copy } from './locales.js'
import type { NativeProjectDescriptor } from './native-session-metadata.js'
import type { RuntimeTarget } from './runtime-targets.js'
import { writeTextToClipboard } from './session-menu-actions.js'
import './composer-workspace-badge.css'

export {
  buildWorkspaceBadgeTooltip,
  type ComposerWorkspaceKind,
  resolveComposerWorkspace,
  type ResolveComposerWorkspaceInput,
  type ResolvedComposerWorkspace,
}

const COPY_FEEDBACK_MS = 1600

function FolderBadgeIcon() {
  return (
    <svg className='cx-workspace-badge-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.25 4.25C2.25 3.7 2.7 3.25 3.25 3.25H6.15L7.45 4.75H12.75C13.3 4.75 13.75 5.2 13.75 5.75V11.75C13.75 12.3 13.3 12.75 12.75 12.75H3.25C2.7 12.75 2.25 12.3 2.25 11.75V4.25Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function CloudBadgeIcon() {
  return (
    <svg className='cx-workspace-badge-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M4.75 12.25H11.5C12.88 12.25 14 11.16 14 9.82C14 8.56 13.02 7.53 11.78 7.41C11.46 5.47 9.78 4 7.75 4C5.7 4 4.02 5.5 3.72 7.47C2.74 7.72 2 8.61 2 9.68C2 11.1 3.23 12.25 4.75 12.25Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function NoWorkspaceBadgeIcon() {
  return (
    <svg className='cx-workspace-badge-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.25 4.75V11.75C2.25 12.3 2.7 12.75 3.25 12.75H11.25M4.5 3.25H6.15L7.45 4.75H12.75C13.3 4.75 13.75 5.2 13.75 5.75V10.5M2.25 2.25L13.75 13.75'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

function CopiedCheckIcon() {
  return (
    <svg className='cx-workspace-badge-icon' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3.5 8.5L6.5 11.5L12.5 4.75'
        stroke='currentColor'
        strokeWidth='1.6'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export type ComposerWorkspaceBadgeProps = {
  readonly t: Copy
  readonly session?: CordisXSessionSummary | CordisXSessionProjection
  readonly fallbackSummary?: CordisXSessionSummary
  readonly runtimeTargets?: readonly RuntimeTarget[]
  readonly nativeProjects?: readonly NativeProjectDescriptor[]
  readonly suppressNativeTitle?: boolean
}

export function ComposerWorkspaceBadge({
  t,
  session,
  fallbackSummary,
  runtimeTargets = [],
  nativeProjects = [],
  suppressNativeTitle = false,
}: ComposerWorkspaceBadgeProps) {
  const [copied, setCopied] = useState(false)
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const workspace = resolveComposerWorkspace({
    session,
    fallbackSummary,
    runtimeTargets,
    nativeProjects,
  })
  const copyValue = workspace.kind === 'none' ? undefined : workspace.copyValue

  useEffect(() => {
    setCopied(false)
    if (copiedTimerRef.current !== undefined) {
      clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = undefined
    }
  }, [copyValue])

  useEffect(() => () => {
    if (copiedTimerRef.current !== undefined) {
      clearTimeout(copiedTimerRef.current)
      copiedTimerRef.current = undefined
    }
  }, [])

  const disconnected = (workspace.kind === 'cloud' || workspace.kind === 'remote') && workspace.disconnected
  const tooltip = buildWorkspaceBadgeTooltip(workspace, t, copied)

  const icon = copied
    ? <CopiedCheckIcon />
    : workspace.kind === 'cloud' || workspace.kind === 'remote'
    ? <CloudBadgeIcon />
    : workspace.kind === 'local'
    ? <FolderBadgeIcon />
    : <NoWorkspaceBadgeIcon />

  const labelContent = workspace.kind === 'none'
    ? <span className='cx-workspace-badge-name'>{t('workspace.badge.none')}</span>
    : workspace.kind === 'cloud'
    ? (
      workspace.name
        ? (
          <>
            <span className='cx-workspace-badge-tag'>{t('workspace.badge.cloud.tag')}</span>
            <span className='cx-workspace-badge-sep' aria-hidden='true'>·</span>
            <span className='cx-workspace-badge-name'>{workspace.name}</span>
          </>
        )
        : <span className='cx-workspace-badge-name'>{t('workspace.badge.cloud.fallback')}</span>
    )
    : workspace.kind === 'remote'
    ? (
      workspace.host && workspace.name && workspace.host !== workspace.name
        ? (
          <>
            <span className='cx-workspace-badge-tag'>{workspace.host}</span>
            <span className='cx-workspace-badge-sep' aria-hidden='true'>/</span>
            <span className='cx-workspace-badge-name'>{workspace.name}</span>
          </>
        )
        : workspace.name
        ? (
          <>
            <span className='cx-workspace-badge-tag'>{t('workspace.badge.remote.tag')}</span>
            <span className='cx-workspace-badge-sep' aria-hidden='true'>·</span>
            <span className='cx-workspace-badge-name'>{workspace.name}</span>
          </>
        )
        : <span className='cx-workspace-badge-name'>{t('workspace.badge.remote.fallback')}</span>
    )
    : <span className='cx-workspace-badge-name'>{workspace.name}</span>

  const ariaSummary = workspace.kind === 'none'
    ? `${t('workspace.badge.aria')}: ${t('workspace.badge.none')}`
    : workspace.kind === 'cloud'
    ? `${t('workspace.badge.aria')}: ${t('workspace.badge.cloud.tag')}${workspace.name ? ` · ${workspace.name}` : ''}${
      disconnected ? ` (${t('workspace.badge.disconnected')})` : ''
    }`
    : workspace.kind === 'remote'
    ? `${t('workspace.badge.aria')}: ${
      workspace.host ? `${workspace.host} / ` : `${t('workspace.badge.remote.tag')} · `
    }${workspace.name || t('workspace.badge.remote.fallback')}${
      disconnected ? ` (${t('workspace.badge.disconnected')})` : ''
    }`
    : `${t('workspace.badge.aria')}: ${workspace.name}`

  const inner = (
    <>
      {icon}
      <span className='cx-workspace-badge-label'>{labelContent}</span>
      {disconnected && <span className='cx-workspace-badge-dot' aria-hidden='true' />}
    </>
  )

  if (copyValue) {
    return (
      <button
        type='button'
        className='cx-workspace-badge cx-workspace-badge-copyable'
        data-workspace-kind={workspace.kind}
        data-disconnected={disconnected ? 'true' : undefined}
        data-copied={copied ? 'true' : undefined}
        aria-label={copied ? `${ariaSummary} (${t('workspace.badge.copied')})` : ariaSummary}
        title={suppressNativeTitle ? undefined : tooltip}
        onClick={() => {
          void writeTextToClipboard(copyValue).then(() => {
            setCopied(true)
            if (copiedTimerRef.current !== undefined) clearTimeout(copiedTimerRef.current)
            copiedTimerRef.current = setTimeout(() => {
              copiedTimerRef.current = undefined
              setCopied(false)
            }, COPY_FEEDBACK_MS)
          }).catch(() => undefined)
        }}
      >
        {inner}
      </button>
    )
  }

  return (
    <span
      className='cx-workspace-badge'
      role='status'
      data-workspace-kind={workspace.kind}
      data-disconnected={disconnected ? 'true' : undefined}
      aria-label={ariaSummary}
      title={suppressNativeTitle ? undefined : tooltip}
    >
      {inner}
    </span>
  )
}
