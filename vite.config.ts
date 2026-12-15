import { fileURLToPath } from 'node:url'
import { cordisXPluginViteConfig } from 'cordisx/vite'

const projectRoot = fileURLToPath(new URL('.', import.meta.url))

const CORDISX_UI_VIRTUAL_ID = '\0cordisx-production-shared:cordisx/ui'
const PUBLIC_HOST_UI_COMPAT_EXPORTS = [
  'WorkspaceColumns',
  'Popover',
  'SearchableMenu',
  'BrandIcon',
  'ReasoningSlider',
  'SessionExecutionPolicyControl',
  'SchemaForm',
  'LoadingState',
] as const

const baseConfig: ReturnType<typeof cordisXPluginViteConfig> = cordisXPluginViteConfig({
  root: projectRoot,
  entry: fileURLToPath(new URL('./src/plugin-conversations.tsx', import.meta.url)),
  outDir: fileURLToPath(new URL('./dist/runtime', import.meta.url)),
  entryFileName: 'module.js',
})

const config: ReturnType<typeof cordisXPluginViteConfig> = {
  ...baseConfig,
  plugins: [
    ...(baseConfig.plugins ?? []),
    {
      name: 'cordisx-public-ui-exports-compat',
      transform(code, id) {
        if (id !== CORDISX_UI_VIRTUAL_ID) return null
        const additions: string[] = []
        for (const symbol of PUBLIC_HOST_UI_COMPAT_EXPORTS) {
          if (!new RegExp(`\\bexport\\s+const\\s+${symbol}\\b`, 'u').test(code)) {
            additions.push(`export const ${symbol} = runtime.ui.${symbol};`)
          }
        }
        return additions.length > 0 ? `${code}\n${additions.join('\n')}\n` : null
      },
    },
  ],
}

export default config
