import type { CordisXModelDescriptor } from 'cordisx/contracts'
import type { Copy } from './locales.js'

export type Choices = { effort: string; mcp: 'default' | 'all' | 'named' | 'review'; names: string }
export const defaults: Choices = { effort: '', mcp: 'default', names: '' }

export function creationSettings(model: CordisXModelDescriptor, choices: Choices) {
  const features = model.features ?? []
  if (!choices.effort && choices.mcp === 'default') return undefined
  if (
    !features.includes('creation-settings/v1')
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
  return {
    contract: 'cordisx.platform-creation-settings/v1' as const,
    schemaVersion: 1 as const,
    ...(choices.effort ? { reasoningEffort: choices.effort } : {}),
    ...(choices.mcp === 'review' ? { reviewMcp: true as const } : {}),
    ...(choices.mcp === 'all'
      ? { disableMcp: 'configured' as const }
      : choices.mcp === 'named'
      ? { disableMcp: names }
      : {}),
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
    return <p>{t(model.hostId === 'agy-local' ? 'agy.tools' : 'defaults')}</p>
  }
  const efforts = features.filter(f => f.startsWith('reasoning-effort/')).map(f => f.slice('reasoning-effort/'.length))
  return (
    <>
      {efforts.length > 0 && (
        <label className='cx-chat-label'>
          {t('effort')}
          <select
            className='cx-chat-input'
            aria-label={t('effort')}
            value={choices.effort}
            onChange={e => setChoices({ ...choices, effort: e.currentTarget.value })}
          >
            <option value=''>{t('provider.default')}</option>
            {efforts.map(e => <option key={e} value={e}>{e}</option>)}
          </select>
        </label>
      )}
      {features.includes('restrict-configured-mcp/v1') && (
        <>
          <label className='cx-chat-label'>
            {t('mcp.services')}
            <select
              className='cx-chat-input'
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
          {choices.mcp === 'named' && (
            <label className='cx-chat-label'>
              {t('server.names')}
              <input
                className='cx-chat-input'
                maxLength={4159}
                value={choices.names}
                onChange={e => setChoices({ ...choices, names: e.currentTarget.value })}
              />
            </label>
          )}
        </>
      )}
      <small className='cx-chat-caption'>{t(model.hostId === 'agy-local' ? 'agy.tools' : 'builtins.host')}</small>
    </>
  )
}
