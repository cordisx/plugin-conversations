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
