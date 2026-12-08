import type { ReactElement } from 'cordisx/react'
import * as cordisxUi from 'cordisx/ui'

export type HostReasoningSliderOption = {
  readonly value: string
  readonly label: string
}

export type HostReasoningSliderProps = {
  readonly className?: string
  readonly 'aria-label': string
  readonly options: readonly HostReasoningSliderOption[]
  readonly value: string
  readonly disabled?: boolean
  readonly pending?: boolean
  readonly fast?: boolean
  readonly onChange: (value: string) => void | Promise<void>
}

type HostReasoningSliderComponent = (props: HostReasoningSliderProps) => ReactElement

const REASONING_SLIDER_KEY = ['Reasoning', 'Slider'].join('')

export function resolveReasoningSlider(): HostReasoningSliderComponent | undefined {
  const candidate = Reflect.get(cordisxUi, REASONING_SLIDER_KEY)
  return typeof candidate === 'function' ? (candidate as HostReasoningSliderComponent) : undefined
}

export function ComposerReasoningSlider({
  className,
  'aria-label': ariaLabel,
  options,
  value,
  disabled = false,
  pending = false,
  fast = false,
  onChange,
}: HostReasoningSliderProps) {
  const HostSlider = resolveReasoningSlider()
  if (HostSlider !== undefined) {
    return (
      <HostSlider
        className={className}
        aria-label={ariaLabel}
        options={options}
        value={value}
        disabled={disabled}
        pending={pending}
        fast={fast}
        onChange={onChange}
      />
    )
  }

  const maxIndex = Math.max(0, options.length - 1)
  const rawIndex = options.findIndex(option => option.value === value)
  const index = rawIndex >= 0 ? rawIndex : 0
  const currentLabel = options[index]?.label ?? value
  const unavailable = disabled || options.length < 2

  return (
    <div
      className={className ? `cx-reasoning-fallback ${className}` : 'cx-reasoning-fallback'}
      data-disabled={unavailable ? 'true' : undefined}
      data-hot={fast && !unavailable && !pending ? 'true' : undefined}
    >
      <input
        type='range'
        className='cx-reasoning-fallback-input'
        aria-label={ariaLabel}
        aria-valuetext={currentLabel}
        aria-busy={pending}
        aria-disabled={unavailable || pending}
        min={0}
        max={maxIndex}
        step={1}
        value={index}
        disabled={unavailable}
        onChange={event => {
          if (pending) return
          const next = options[Number(event.currentTarget.value)]
          if (next !== undefined && next.value !== value) void onChange(next.value)
        }}
        onKeyDown={event => {
          if (
            ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)
          ) {
            event.stopPropagation()
            if (pending) event.preventDefault()
          }
        }}
      />
      <div className='cx-reasoning-fallback-marks' aria-hidden='true'>
        {options.map((option, optionIndex) => (
          <span key={option.value} data-active={optionIndex <= index ? 'true' : undefined} />
        ))}
      </div>
    </div>
  )
}
