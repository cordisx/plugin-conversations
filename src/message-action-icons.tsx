import { Icon } from 'cordisx/ui'

export function CopyIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return <Icon name='host:copy' className={className} aria-hidden='true' />
}

/** Minimal quotation-mark glyph: the 64-key Protocol icon catalog has no dedicated quote icon. */
export function QuoteIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} width='15' height='15' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3.5 8.5H6.5V12H3.5V8.5ZM3.5 8.5C3.5 6 4.7 4.4 6.5 3.8M9.5 8.5H12.5V12H9.5V8.5ZM9.5 8.5C9.5 6 10.7 4.4 12.5 3.8'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

export function CommentIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return <Icon name='host:chat' className={className} aria-hidden='true' />
}

export function MoreDotsIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return <Icon name='host:more' className={className} aria-hidden='true' />
}

export function CodeIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return <Icon name='host:turns-control' className={className} aria-hidden='true' />
}

export function EditDraftIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return <Icon name='host:edit' className={className} aria-hidden='true' />
}

export function DeleteTrashIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return <Icon name='host:delete' className={className} aria-hidden='true' />
}

export function CloseSmallIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return <Icon name='host:close' className={className} aria-hidden='true' />
}

export function MarkdownIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return <Icon name='file' className={className} aria-hidden='true' />
}

/** Crisp waveform/pulse analytics glyph for Trace Analytics triggers and context menu items. */
export function TraceAnalyticsIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} width='16' height='16' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2 10.5H4.2L5.8 5.2L8.2 12L10.3 3.8L12 8.5H14'
        stroke='currentColor'
        strokeWidth='1.5'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Crisp open-in-new-tab external square-arrow icon for ChatHeader quick action. */
export function ExternalTabIcon({ className = 'cx-btn-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} width='16' height='16' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M9.5 2.75H13.25V6.5M13 3L7.5 8.5M11.75 9.25V12.25C11.75 12.8 11.3 13.25 10.75 13.25H3.75C3.2 13.25 2.75 12.8 2.75 12.25V5.25C2.75 4.7 3.2 4.25 3.75 4.25H6.75'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Minimal expand/collapse chevron-vertical icon for activity context menu. */
export function ExpandToggleIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M5 6L8 3.25L11 6M5 10L8 12.75L11 10'
        stroke='currentColor'
        strokeWidth='1.4'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Crisp checklist icon for entering multi-select mode. */
export function MultiSelectIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} width='15' height='15' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M2.5 4.75L4 6.25L6.5 3.5M8.5 5H13.5M2.5 11L4 12.5L6.5 9.75M8.5 11.25H13.5'
        stroke='currentColor'
        strokeWidth='1.45'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Crisp download/export tray icon for batch export popover trigger. */
export function ExportFileIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} width='15' height='15' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M8 2.5V10.25M5.25 7.5L8 10.25L10.75 7.5M2.75 11.25V12.5C2.75 13.05 3.2 13.5 3.75 13.5H12.25C12.8 13.5 13.25 13.05 13.25 12.5V11.25'
        stroke='currentColor'
        strokeWidth='1.45'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Crisp image frame icon for rendering shareable PNG cards. */
export function ShareImageIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} width='15' height='15' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <rect x='2.25' y='2.75' width='11.5' height='10.5' rx='2' stroke='currentColor' strokeWidth='1.4' />
      <circle cx='5.75' cy='6' r='1.1' fill='currentColor' />
      <path
        d='M3.25 11.75L6.5 8.5L8.75 10.5L10.75 8.5L13 11'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}

/** Crisp branch/new-thread icon for starting a new chat from selected messages. */
export function NewChatBranchIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} width='15' height='15' viewBox='0 0 16 16' fill='none' aria-hidden='true'>
      <path
        d='M3 3.75C3 3.2 3.45 2.75 4 2.75H12C12.55 2.75 13 3.2 13 3.75V9.75C13 10.3 12.55 10.75 12 10.75H6.5L3.5 13.25V10.75H4C3.45 10.75 3 10.3 3 9.75V3.75Z'
        stroke='currentColor'
        strokeWidth='1.35'
        strokeLinejoin='round'
      />
      <path d='M8 5V8.5M6.25 6.75H9.75' stroke='currentColor' strokeWidth='1.4' strokeLinecap='round' />
    </svg>
  )
}

/** Compact check mark inside circular multi-select indicator. */
export function CheckGlyphIcon({ className = 'cx-msg-select-check-svg' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 14 14' fill='none' aria-hidden='true'>
      <path
        d='M3.2 7.2L5.8 9.8L10.8 4.4'
        stroke='currentColor'
        strokeWidth='1.9'
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    </svg>
  )
}
