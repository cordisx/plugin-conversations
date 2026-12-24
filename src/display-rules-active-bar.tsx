import * as cordisxUi from 'cordisx/ui'
import type { Copy } from './locales.js'
import type { DisplayRulesMode } from './sidebar-display-rules.js'
import './display-rules-active-bar.css'

const { Button } = cordisxUi

export function DisplayRulesActiveBar({
  t,
  mode = 'blacklist',
  totalHiddenCount,
  activeRuleCount,
  bypass,
  onToggleBypass,
  onOpenManage,
}: {
  readonly t: Copy
  readonly mode?: DisplayRulesMode
  readonly totalHiddenCount: number
  readonly activeRuleCount: number
  readonly bypass: boolean
  readonly onToggleBypass: () => void
  readonly onOpenManage: () => void
}) {
  if (activeRuleCount === 0 || (!bypass && totalHiddenCount === 0)) return null

  return (
    <div
      className='cx-rules-active-bar'
      role='status'
      data-rules-bar='true'
      data-rules-mode={mode}
      data-bypass={bypass ? 'true' : undefined}
    >
      <span className='cx-rules-active-summary'>
        {bypass
          ? t('rules.banner.bypassed')
          : `${t('rules.banner.hidden.prefix')} ${totalHiddenCount} ${t('rules.banner.hidden.suffix')}`}
      </span>
      <span className='cx-rules-active-actions'>
        <Button
          variant='ghost'
          className='cx-rules-chip-btn'
          data-rules-action='manage'
          onClick={onOpenManage}
        >
          {t('rules.banner.manage')}
        </Button>
        <Button
          variant='ghost'
          className='cx-rules-chip-btn'
          data-rules-action='toggle-bypass'
          onClick={onToggleBypass}
        >
          {bypass ? t('rules.banner.restore') : t('rules.banner.show.all')}
        </Button>
      </span>
    </div>
  )
}
