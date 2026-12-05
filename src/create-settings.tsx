import type { PlatformCreationSettingsV1 } from '@cordisx/protocol/platform-creation-settings/v1'
import type { CordisXModelDescriptor } from 'cordisx/contracts'
import type { Copy } from './locales.js'

export type PlatformCreationSettingsV2 =
  & Omit<PlatformCreationSettingsV1, 'contract' | 'schemaVersion'>
  & {
    readonly contract: 'cordisx.platform-creation-settings/v2'
    readonly schemaVersion: 2
    readonly fastMode: boolean
  }

export type CreateSettingsPayload = PlatformCreationSettingsV1 | PlatformCreationSettingsV2

export type Choices = {
  effort: string
  mcp: 'default' | 'all' | 'named' | 'review'
  names: string
  fastMode?: boolean
}
export const defaults: Choices = { effort: '', mcp: 'default', names: '' }

export function creationSettings(model: CordisXModelDescriptor, choices: Choices): CreateSettingsPayload | undefined {
  const features = model.features ?? []
  const hasFastChoice = typeof choices.fastMode === 'boolean'
  if (!choices.effort && choices.mcp === 'default' && !hasFastChoice) return undefined
  if (
    !features.includes('creation-settings/v1')
    || hasFastChoice && !features.includes('fast-mode/v1')
    || choices.effort && !features.includes('reasoning-effort/' + choices.effort)
    || choices.mcp !== 'default' && !features.includes('restrict-configured-mcp/v1')
  ) throw Error('options.unavailable')
  if (choices.mcp === 'review' && !features.includes('review-mcp/v1')) throw Error('options.unavailable')
  const names = choices.names.split(',').map(s => s.trim())
  if (
    choices.mcp === 'named'
    && (!names.every(n => /^[a-zA-Z0-9_-]{1,64}$/u.test(n)) || names.length > 64
      || new Set(names).size !== names.length)
  ) throw Error('invalid.names')
  const shared = {
    ...(choices.effort ? { reasoningEffort: choices.effort } : {}),
    ...(choices.mcp === 'review' ? { reviewMcp: true as const } : {}),
    ...(choices.mcp === 'all'
      ? { disableMcp: 'configured' as const }
      : choices.mcp === 'named'
      ? { disableMcp: names }
      : {}),
  }
  if (hasFastChoice) {
    return {
      contract: 'cordisx.platform-creation-settings/v2' as const,
      schemaVersion: 2 as const,
      fastMode: choices.fastMode as boolean,
      ...shared,
    }
  }
  return {
    contract: 'cordisx.platform-creation-settings/v1' as const,
    schemaVersion: 1 as const,
    ...shared,
  }
}

export function CreateSettings({ t, model, choices, setChoices }: {
  t: Copy
  model: CordisXModelDescriptor
  choices: Choices
  setChoices: (c: Choices) => void
}) {
  const features = model.features ?? []
  if (!features.includes('creation-settings/v1')) {
    return <p className='cx-notice cx-notice-subtle'>{t(model.hostId === 'agy-local' ? 'agy.tools' : 'defaults')}</p>
  }
  const efforts = features.filter(f => f.startsWith('reasoning-effort/')).map(f => f.slice('reasoning-effort/'.length))
  const hasMcp = features.includes('restrict-configured-mcp/v1')
  return (
    <div className='cx-settings-block'>
      {(efforts.length > 0 || hasMcp) && (
        <div className='cx-field-grid'>
          {efforts.length > 0 && (
            <label className='cx-chat-label'>
              <span className='cx-label-text'>{t('effort')}</span>
              <select
                className='cx-chat-input cx-select'
                aria-label={t('effort')}
                value={choices.effort}
                onChange={e => setChoices({ ...choices, effort: e.currentTarget.value })}
              >
                <option value=''>{t('provider.default')}</option>
                {efforts.map(e => <option key={e} value={e}>{e}</option>)}
              </select>
            </label>
          )}
          {hasMcp && (
            <label className='cx-chat-label'>
              <span className='cx-label-text'>{t('mcp.services')}</span>
              <select
                className='cx-chat-input cx-select'
                aria-label={t('mcp.services')}
                value={choices.mcp}
                onChange={e => setChoices({ ...choices, mcp: e.currentTarget.value as Choices['mcp'] })}
              >
                <option value='default'>{t('provider.default')}</option>
                {features.includes('review-mcp/v1') && <option value='review'>{t('review.mcp')}</option>}
                <option value='all'>{t('disable.configured')}</option>
                <option value='named'>{t('disable.named')}</option>
              </select>
            </label>
          )}
        </div>
      )}
      {hasMcp && choices.mcp === 'named' && (
        <label className='cx-chat-label'>
          <span className='cx-label-text'>{t('server.names')}</span>
          <input
            className='cx-chat-input'
            maxLength={4159}
            value={choices.names}
            onChange={e => setChoices({ ...choices, names: e.currentTarget.value })}
          />
        </label>
      )}
      <small className='cx-chat-caption'>{t(model.hostId === 'agy-local' ? 'agy.tools' : 'builtins.host')}</small>
    </div>
  )
}
