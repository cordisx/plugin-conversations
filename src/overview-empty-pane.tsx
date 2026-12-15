import * as cordisxUi from 'cordisx/ui'
import { HostLoadingState } from './host-loading-state.js'
import type { Copy } from './locales.js'

const { Button, EmptyState, Icon } = cordisxUi

type Props = {
  readonly t: Copy
  readonly showExpandListButton: boolean
  readonly unavailable: boolean
  readonly catalogLoaded?: boolean
  readonly hasSessions: boolean
  readonly canCreate: boolean
  readonly busy: boolean
  readonly onExpandList: () => void
  readonly onOpenCreate: () => void
}

export function OverviewEmptyPane({
  t,
  showExpandListButton,
  unavailable,
  catalogLoaded = true,
  hasSessions,
  canCreate,
  busy,
  onExpandList,
  onOpenCreate,
}: Props) {
  return (
    <section className='cx-empty-pane'>
      {showExpandListButton && (
        <header className='cx-pane-header'>
          <div className='cx-header-main'>
            <Button
              variant='ghost'
              presentation='icon'
              className='cx-expand-list-btn'
              aria-label={t('expand.list')}
              title={t('expand.list')}
              aria-expanded={false}
              onClick={onExpandList}
            >
              <Icon name='host:sidebar-expand' className='cx-btn-icon' aria-hidden='true' />
            </Button>
          </div>
        </header>
      )}
      <div className='cx-empty-state'>
        {!unavailable && !catalogLoaded && !hasSessions
          ? (
            <HostLoadingState
              variant='page'
              label={t('list.loading')}
              delayed
              fallback={
                <p className='cx-empty-text' role='status'>
                  {t('list.loading')}
                </p>
              }
            />
          )
          : (
            <EmptyState
              title={unavailable
                ? t('no.connection')
                : hasSessions
                ? t('select.chat')
                : t('empty')}
              action={!unavailable && !hasSessions && canCreate
                ? (
                  <Button variant='secondary' disabled={busy} onClick={onOpenCreate}>
                    <span className='cx-btn-content'>
                      <Icon name='create' className='cx-btn-icon' aria-hidden='true' />
                      <span>{t('new.chat')}</span>
                    </span>
                  </Button>
                )
                : undefined}
            />
          )}
      </div>
    </section>
  )
}
