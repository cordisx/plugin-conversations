import type { CordisXReactPageProps, CordisXRouteReference } from 'cordisx/contracts'
import type { Ref } from './session.js'

export type ConversationView =
  | { readonly kind: 'list' | 'create' }
  | { readonly kind: 'session'; readonly ref: Ref }

const valid = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= limit && !/[\p{Cc}]/u.test(value)

export function conversationRoute(
  mount: Pick<CordisXReactPageProps, 'routeId' | 'routeDefinitionId' | 'outlet' | 'params' | 'navigation'>,
) {
  const base = mount.outlet === 'manager.content' ? 'web-chat' : 'chat'
  const id = mount.routeDefinitionId ?? mount.routeId?.replace(/^conversations:/u, '')
  // Minimal test mounts and legacy Hosts may have no route context.
  if (!id || !mount.navigation) return undefined
  const { providerId, sessionId } = mount.params ?? {}
  let view: ConversationView
  if (id === base) view = { kind: 'list' }
  else if (id === base + '-new') view = { kind: 'create' }
  else if (id === base + '-session' && valid(providerId, 256) && valid(sessionId, 512)) {
    view = { kind: 'session', ref: { providerId, remoteSessionId: sessionId } }
  } else throw Error('invalid-route')
  const reference = (target: ConversationView): CordisXRouteReference => {
    if (target.kind === 'session') {
      return {
        id: base + '-session',
        params: { providerId: target.ref.providerId, sessionId: target.ref.remoteSessionId },
      }
    }
    return { id: target.kind === 'create' ? base + '-new' : base }
  }
  return {
    view,
    navigate: (target: ConversationView) => mount.navigation.navigate(reference(target)),
    resolveSessionLink: async (ref: Ref) => {
      const result = await mount.navigation.resolveLink?.(reference({ kind: 'session', ref }))
      return result?.status === 'accepted' ? result.url : undefined
    },
  }
}

export type ConversationRoute = NonNullable<ReturnType<typeof conversationRoute>>

export type RouteViewState = {
  readonly selected: Ref | undefined
  readonly creating: boolean
  readonly mobileList: boolean
}

export function conversationViewKey(view: ConversationView | undefined): string {
  if (!view) return ''
  if (view.kind === 'session') return `session:${JSON.stringify([view.ref.providerId, view.ref.remoteSessionId])}`
  return view.kind
}

export function initialRouteViewState(view: ConversationView | undefined): RouteViewState {
  return {
    selected: view?.kind === 'session' ? view.ref : undefined,
    creating: view?.kind === 'create',
    mobileList: !view || view.kind === 'list',
  }
}

export function transitionRouteViewState(
  previous: RouteViewState,
  nextView: ConversationView,
): RouteViewState {
  if (nextView.kind === 'session') {
    const sameRef = previous.selected !== undefined
      && previous.selected.providerId === nextView.ref.providerId
      && previous.selected.remoteSessionId === nextView.ref.remoteSessionId
    return {
      selected: sameRef ? previous.selected : nextView.ref,
      creating: false,
      mobileList: false,
    }
  }
  if (nextView.kind === 'create') {
    return {
      selected: previous.selected,
      creating: true,
      mobileList: false,
    }
  }
  return {
    selected: undefined,
    creating: false,
    mobileList: true,
  }
}

export function shouldDefaultToCreatePane(input: {
  readonly creating: boolean
  readonly selected: Ref | undefined
  readonly unavailable: boolean
  readonly canCreate: boolean
}): boolean {
  return input.creating || (!input.selected && !input.unavailable && input.canCreate)
}

export function shouldApplyStartupRestore(input: {
  readonly live: boolean
  readonly userInteracted: boolean
  readonly initialRouteKey: string
  readonly currentRouteKey: string
}): boolean {
  return input.live
    && !input.userInteracted
    && input.currentRouteKey === input.initialRouteKey
}
