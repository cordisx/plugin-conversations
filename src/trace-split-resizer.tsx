import type { TraceSplitResizerBindings } from './use-trace-split-resize.js'
import './trace-split-resize.css'

export function TraceSplitResizer({
  ariaLabel,
  splitterProps,
  dataAttr,
}: {
  readonly ariaLabel: string
  readonly splitterProps: TraceSplitResizerBindings
  readonly dataAttr?: 'wf' | 'ctx'
}) {
  return (
    <div
      className='cx-trace-split-resizer'
      data-trace-resizer={dataAttr ?? 'true'}
      data-wf-resizer={dataAttr === 'wf' ? 'true' : undefined}
      data-ctx-resizer={dataAttr === 'ctx' ? 'true' : undefined}
      aria-label={ariaLabel}
      title={ariaLabel}
      {...splitterProps}
    >
      <span className='cx-trace-split-resizer-line' aria-hidden='true' />
    </div>
  )
}
