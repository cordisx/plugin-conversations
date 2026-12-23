import type { CordisXPlatform } from 'cordisx/contracts'
import { lazy, Suspense, useEffect } from 'cordisx/react'
import type { ModelProvidersFacade } from './brand-icons.js'
import type { ConversationRoute } from './conversation-route.js'
import { HostLoadingState } from './host-loading-state.js'
import type { Copy } from './locales.js'
import { useProviderIcons } from './overview-header-bridge.js'
import { key } from './session.js'
import { type readSessionPrincipal, resolveGuestScopeRef } from './session-principal.js'

export const loadChatPane = () => import('./chat-pane.js').then(m => ({ default: m.ChatPane }))
export const LazyChatPane = lazy(loadChatPane)

export const loadGuestChatPane = () => import('./guest-chat-pane.js').then(m => ({ default: m.GuestChatPane }))
export const LazyGuestChatPane = lazy(loadGuestChatPane)

export const loadOverviewCreatePane = () =>
  import('./overview-create-pane.js').then(m => ({ default: m.OverviewCreatePane }))
export const LazyOverviewCreatePane = lazy(loadOverviewCreatePane)

export const loadOptimisticCreateChatPane = () =>
  import('./optimistic-create.js').then(m => ({ default: m.OptimisticCreateChatPane }))
export const LazyOptimisticCreateChatPane = lazy(loadOptimisticCreateChatPane)

export function ChatPaneLoadingSkeleton({
  guestReadOnly = false,
  label,
  delayed = true,
}: {
  readonly guestReadOnly?: boolean
  readonly label?: string
  readonly delayed?: boolean
}) {
  return (
    <section
      className='cx-chat-pane cx-chat-pane-skeleton'
      data-guest-readonly={guestReadOnly ? 'true' : undefined}
    >
      <div className='cx-pane-header' aria-hidden='true' />
      <HostLoadingState
        variant='panel'
        label={label}
        delayed={delayed}
        style={{ flex: 1 }}
        fallback={
          <div className='cx-list-skeleton' role='status' aria-busy='true' aria-label={label}>
            <div className='cx-list-skeleton-row' />
            <div className='cx-list-skeleton-row' />
            <div className='cx-list-skeleton-row' />
          </div>
        }
      />
    </section>
  )
}

export function GuestReadOnlyOverviewPage({
  t,
  platform,
  embedded = false,
  modelProviders,
  route,
  principal,
}: {
  readonly t: Copy
  readonly platform: CordisXPlatform
  readonly embedded?: boolean
  readonly modelProviders?: ModelProvidersFacade
  readonly route?: ConversationRoute
  readonly principal: ReturnType<typeof readSessionPrincipal>
}) {
  const providerIcons = useProviderIcons(modelProviders)
  const target = resolveGuestScopeRef(principal) ?? (route?.view.kind === 'session' ? route.view.ref : undefined)
  const allowLiveStream = principal?.scope?.allowLiveStream === true
  useEffect(() => {
    if (target) void loadGuestChatPane()
  }, [target])
  return (
    <div
      className='cx-conversations'
      data-embedded={embedded ? 'true' : undefined}
      data-guest-readonly='true'
    >
      <main className='cx-chat-main'>
        {target
          ? (
            <Suspense fallback={<ChatPaneLoadingSkeleton guestReadOnly label={t('chat.loading')} />}>
              <LazyGuestChatPane
                t={t}
                key={key(target)}
                platform={platform}
                target={target}
                allowLiveStream={allowLiveStream}
                providerIcons={providerIcons}
              />
            </Suspense>
          )
          : (
            <section className='cx-empty-pane' data-guest-readonly='true'>
              <p className='cx-log-empty'>{t('guest.scope.missing')}</p>
            </section>
          )}
      </main>
    </div>
  )
}
