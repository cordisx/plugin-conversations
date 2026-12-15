import type { HTMLAttributes, ReactElement, ReactNode } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'

export type LoadingStateVariant = 'fullscreen' | 'page' | 'panel' | 'inline'
export type LoadingStateSize = 'sm' | 'md' | 'lg'

export interface LoadingStateProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  readonly variant?: LoadingStateVariant
  readonly size?: LoadingStateSize
  readonly label?: ReactNode
  readonly description?: ReactNode
  readonly delayed?: boolean
}

export type HostLoadingStateComponent = (props: LoadingStateProps) => ReactElement

export interface HostLoadingStateProps extends LoadingStateProps {
  /** Fallback rendered on older Hosts that do not export `cordisx/ui` `LoadingState`. */
  readonly fallback?: ReactNode
  /** Optional override for unit tests; defaults to Host `cordisx/ui` `LoadingState`. */
  readonly loadingStateComponent?: HostLoadingStateComponent | null
}

const LOADING_STATE_KEY = 'LoadingState'

/**
 * Resolve Host `cordisx/ui` `LoadingState` when exported by the active Host runtime.
 * Returns `undefined` on older Hosts (e.g. `1.2.0`) so callers can degrade cleanly.
 */
export function resolveHostLoadingState(
  uiModule: Record<string, unknown> = cordisxUi,
): HostLoadingStateComponent | undefined {
  const candidate = Reflect.get(uiModule, LOADING_STATE_KEY)
  return typeof candidate === 'function' ? (candidate as HostLoadingStateComponent) : undefined
}

/**
 * Renders Host's unified branded `LoadingState` (`SharedReactRuntime.ui.LoadingState`) when
 * available, falling back cleanly to lightweight plugin UI on older Hosts.
 */
export function HostLoadingState({
  variant = 'panel',
  size,
  label,
  description,
  delayed = false,
  fallback,
  loadingStateComponent,
  className,
  ...rest
}: HostLoadingStateProps): ReactElement | null {
  const HostComponent = loadingStateComponent === null
    ? undefined
    : typeof loadingStateComponent === 'function'
    ? loadingStateComponent
    : resolveHostLoadingState()

  if (HostComponent !== undefined) {
    return (
      <HostComponent
        variant={variant}
        size={size}
        label={label}
        description={description}
        delayed={delayed}
        className={className}
        {...rest}
      />
    )
  }

  if (fallback !== undefined) {
    return fallback === null ? null : <>{fallback}</>
  }

  const fallbackClassName = className
    ?? (variant === 'page' || variant === 'fullscreen' ? 'cx-empty-text' : 'cx-log-empty')

  return (
    <div
      role='status'
      aria-busy='true'
      aria-live='polite'
      className={fallbackClassName}
      {...rest}
    >
      {label}
      {variant !== 'inline' && description ? <span>{description}</span> : null}
    </div>
  )
}
