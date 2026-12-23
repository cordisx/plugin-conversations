import { Button } from 'cordisx/ui'
import type { ChatPaneSplitActions } from './chat-pane-types.js'
import type { Copy } from './locales.js'

export function SplitRightIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox='0 0 16 16' width='14' height='14' fill='none' className={className} aria-hidden='true'>
      <rect x='2' y='2.5' width='12' height='11' rx='1.5' stroke='currentColor' strokeWidth='1.3' />
      <rect x='8' y='2.5' width='6' height='11' rx='1.2' fill='currentColor' fillOpacity='0.22' />
      <line x1='8' y1='2.5' x2='8' y2='13.5' stroke='currentColor' strokeWidth='1.3' />
    </svg>
  )
}

export function SplitLeftIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox='0 0 16 16' width='14' height='14' fill='none' className={className} aria-hidden='true'>
      <rect x='2' y='2.5' width='12' height='11' rx='1.5' stroke='currentColor' strokeWidth='1.3' />
      <rect x='2' y='2.5' width='6' height='11' rx='1.2' fill='currentColor' fillOpacity='0.22' />
      <line x1='8' y1='2.5' x2='8' y2='13.5' stroke='currentColor' strokeWidth='1.3' />
    </svg>
  )
}

export function SplitTopIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox='0 0 16 16' width='14' height='14' fill='none' className={className} aria-hidden='true'>
      <rect x='2' y='2.5' width='12' height='11' rx='1.5' stroke='currentColor' strokeWidth='1.3' />
      <rect x='2' y='2.5' width='12' height='5.5' rx='1.2' fill='currentColor' fillOpacity='0.22' />
      <line x1='2' y1='8' x2='14' y2='8' stroke='currentColor' strokeWidth='1.3' />
    </svg>
  )
}

export function SplitBottomIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox='0 0 16 16' width='14' height='14' fill='none' className={className} aria-hidden='true'>
      <rect x='2' y='2.5' width='12' height='11' rx='1.5' stroke='currentColor' strokeWidth='1.3' />
      <rect x='2' y='8' width='12' height='5.5' rx='1.2' fill='currentColor' fillOpacity='0.22' />
      <line x1='2' y1='8' x2='14' y2='8' stroke='currentColor' strokeWidth='1.3' />
    </svg>
  )
}

export function SplitDownIcon({ className }: { readonly className?: string }) {
  return <SplitBottomIcon className={className} />
}

export function MaximizePaneIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox='0 0 16 16' width='14' height='14' fill='none' className={className} aria-hidden='true'>
      <path
        d='M6 2.5H2.5V6M10 2.5H13.5V6M13.5 10V13.5H10M6 13.5H2.5V10'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function RestorePaneIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox='0 0 16 16' width='14' height='14' fill='none' className={className} aria-hidden='true'>
      <path
        d='M6 2.5V6H2.5M10 2.5V6H13.5M13.5 10H10V13.5M2.5 10H6V13.5'
        stroke='currentColor'
        strokeWidth='1.3'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function ClosePaneIcon({ className }: { readonly className?: string }) {
  return (
    <svg viewBox='0 0 16 16' width='14' height='14' fill='none' className={className} aria-hidden='true'>
      <path
        d='M4 4L12 12M12 4L4 12'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
      />
    </svg>
  )
}

/**
 * Pane controls rendered inside a multi-pane header only.
 * Single-pane mode stays clean; users enter multi-pane via drag-to-right or card menu.
 */
export function SplitPaneHeaderActions({
  t,
  actions,
}: {
  readonly t: Copy
  readonly actions: ChatPaneSplitActions
}) {
  if (!actions.isMultiPane) return null
  return (
    <div className='cx-split-pane-header-actions'>
      <Button
        variant='ghost'
        presentation='icon'
        className='cx-split-pane-header-btn'
        aria-label={actions.isMaximized ? t('pane.restore') : t('pane.maximize')}
        title={actions.isMaximized ? t('pane.restore') : t('pane.maximize')}
        data-split-action='toggle-maximize'
        onClick={actions.onToggleMaximize}
      >
        {actions.isMaximized ? <RestorePaneIcon /> : <MaximizePaneIcon />}
      </Button>
      <Button
        variant='ghost'
        presentation='icon'
        className='cx-split-pane-header-btn'
        aria-label={t('pane.close')}
        title={t('pane.close')}
        data-split-action='close-pane'
        onClick={actions.onClosePane}
      >
        <ClosePaneIcon />
      </Button>
    </div>
  )
}
