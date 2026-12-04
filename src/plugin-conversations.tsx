import { messages } from './locales.js'
import type { Context } from '@deepseek-ai/cordis'
import { defineReactPage, lazy, Suspense } from 'cordisx/react'
import {
  CORDISX_PAGE_SCHEMA_V3,
  CORDISX_PLUGIN_MANIFEST_SCHEMA_V13,
  CORDISX_ROUTE_SCHEMA_V2,
  type CordisXPluginManifestV13,
} from 'cordisx/contracts'

export const name = 'conversations'
export const inject = ['i18n', 'pages', 'routes', 'slots', 'platform', 'documents']
const exact = ['tasks.content.read', 'tasks.create', 'tasks.control', 'turns.submit', 'turns.control'] as const
export const manifest = {
  $schema: CORDISX_PLUGIN_MANIFEST_SCHEMA_V13,
  schemaVersion: 13,
  id: name,
  name: 'Conversations',
  services: [],
  capabilities: [
    { name: 'models.read', required: false, scope: {} },
    { name: 'tasks.catalog.read', required: false, scope: {} },
    ...exact.map(name => ({ name, required: false as const, scope: { runtime: 'exact-request' as const } })),
  ],
} satisfies CordisXPluginManifestV13

const title = { key: 'title', fallback: 'Conversations' }
const description = { key: 'description', fallback: 'Chat with a model available through CordisX.' }
const Page = lazy(async () => ({ default: (await import('./overview-page.js')).OverviewPage }))
export function apply(ctx: Context) {
  ctx.i18n.define({
    namespace: name,
    locale: 'en',
    default: true,
    messages: { ...messages(1), title: 'Conversations', description: description.fallback },
  })
  ctx.i18n.define({
    namespace: name,
    locale: 'zh-CN',
    messages: { ...messages(0), title: '对话', description: '使用 CordisX 中可用的模型进行对话。' },
  })
  ctx.pages.register(
    { $schema: CORDISX_PAGE_SCHEMA_V3, schemaVersion: 3, id: 'chat', title, description, icon: 'host:info' },
    defineReactPage(({ t }) => (
      <Suspense fallback={null}>
        <Page t={t} platform={ctx.platform} documents={ctx.documents} />
      </Suspense>
    )),
  )
  ctx.routes.register({
    $schema: CORDISX_ROUTE_SCHEMA_V2,
    schemaVersion: 2,
    id: 'chat',
    path: '/main/conversations',
    outlet: 'main',
    page: 'chat',
    title,
    description,
  })
  ctx.slots.register({ name: 'sidebar.navigation.items', id: 'open', order: 10 }, {
    label: title,
    icon: 'host:open',
    route: { id: 'chat' },
  })
}
