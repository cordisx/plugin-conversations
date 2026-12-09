import { Icon } from 'cordisx/ui'

export function CopyIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return <Icon name='host:copy' className={className} aria-hidden='true' />
}

/** Minimal quotation-mark glyph: the 64-key Protocol icon catalog has no dedicated quote icon. */
export function QuoteIcon({ className = 'cx-msg-icon' }: { readonly className?: string }) {
  return (
    <svg className={className} viewBox='0 0 16 16' fill='none' aria-hidden='true'>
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
