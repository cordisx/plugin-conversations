import type { Copy } from './locales.js'
import type { ParsedToolActivityDisplay } from './tool-activity-format.js'
import './activity-run.css'

export function ToolActivityBody({
  display,
  t,
  variant = 'step',
}: {
  readonly display: ParsedToolActivityDisplay
  readonly t: Copy
  readonly variant?: 'step' | 'standalone'
}) {
  const argsContent = display.argsText ?? display.commandLine
  if (!argsContent && !display.outputText) return null

  return (
    <div className='cx-tool-detail' data-variant={variant}>
      {argsContent && (
        <section className='cx-tool-section' data-section='args'>
          <div className='cx-tool-section-head'>
            <span className='cx-tool-section-label'>{t('activity.tool-args')}</span>
            {display.workdir && (
              <span className='cx-tool-workdir' title={display.workdir}>
                <span className='cx-tool-workdir-label'>{t('activity.tool-workdir')}</span>
                <code className='cx-tool-workdir-path'>{display.workdir}</code>
              </span>
            )}
          </div>
          <pre
            className='cx-chat-original cx-tool-code'
            data-format={display.argsIsJson ? 'json' : 'text'}
          >
            <code>{argsContent}</code>
          </pre>
        </section>
      )}
      {display.outputText && (
        <section className='cx-tool-section' data-section='output'>
          <div className='cx-tool-section-head'>
            <span className='cx-tool-section-label'>{t('activity.tool-output')}</span>
          </div>
          <pre className='cx-chat-original cx-tool-code cx-tool-output-code'>
            <code>{display.outputText}</code>
          </pre>
        </section>
      )}
    </div>
  )
}
