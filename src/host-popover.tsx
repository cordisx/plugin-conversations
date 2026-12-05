import type { CSSProperties, ReactElement, ReactNode } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'

export type HostPopoverProps = {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly trigger: ReactElement
  readonly content: ReactNode
  readonly placement?: 'top' | 'bottom'
  readonly align?: 'start' | 'end'
  readonly role?: 'menu' | 'listbox' | 'dialog'
  readonly 'aria-label'?: string
  readonly className?: string
  readonly style?: CSSProperties
}

type HostPopoverComponent = (props: HostPopoverProps) => ReactElement

const POPOVER_KEY = 'Popover'

function resolvePopover(): HostPopoverComponent | undefined {
  const candidate = Reflect.get(cordisxUi, POPOVER_KEY)
  return typeof candidate === 'function' ? (candidate as HostPopoverComponent) : undefined
}

export function hasHostPopover(): boolean {
  return resolvePopover() !== undefined
}

export function ComposerPopover({
  open,
  onOpenChange,
  trigger,
  content,
  placement = 'top',
  align = 'start',
  role = 'dialog',
  className,
  'aria-label': ariaLabel,
}: HostPopoverProps) {
  const HostPopover = resolvePopover()
  if (HostPopover !== undefined) {
    return (
      <HostPopover
        open={open}
        onOpenChange={onOpenChange}
        trigger={trigger}
        content={content}
        placement={placement}
        align={align}
        role={role}
        aria-label={ariaLabel}
        className={className}
      />
    )
  }
  return (
    <div className='cx-menu-anchor'>
      {trigger}
      {open && (
        <div className={className ?? 'cx-composer-menu'} role={role} aria-label={ariaLabel}>
          {content}
        </div>
      )}
    </div>
  )
}
