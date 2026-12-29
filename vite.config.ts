import { fileURLToPath } from 'node:url'
import { cordisXPluginViteConfig } from 'cordisx/vite'

const projectRoot = fileURLToPath(new URL('.', import.meta.url))

const CORDISX_UI_VIRTUAL_ID = '\0cordisx-production-shared:cordisx/ui'
const PUBLIC_HOST_UI_COMPAT_EXPORTS = [
  'WorkspaceColumns',
  'SplitWorkbench',
  'Popover',
  'SearchableMenu',
  'BrandIcon',
  'ReasoningSlider',
  'SessionExecutionPolicyControl',
  'SchemaForm',
  'PanZoomCanvas',
  'ResourceViewer',
  'ResourceViewerProvider',
  'useResourceViewer',
  'LoadingState',
  'IconButton',
  'Input',
  'Switch',
  'registerShortcutDefinitions',
  'useRegisteredShortcuts',
  'getShortcutBinding',
  'useShortcutBinding',
  'useShortcutBindings',
  'matchesShortcutEvent',
  'formatShortcutLabel',
] as const

const baseConfig: ReturnType<typeof cordisXPluginViteConfig> = cordisXPluginViteConfig({
  root: projectRoot,
  entry: fileURLToPath(new URL('./src/plugin-conversations.tsx', import.meta.url)),
  outDir: fileURLToPath(new URL('./dist/runtime', import.meta.url)),
  entryFileName: 'module.js',
})

const compareEn = (left: string, right: string): number => left.localeCompare(right, 'en')

const sortStringsEn = (values: unknown): unknown =>
  Array.isArray(values) && values.every((item): item is string => typeof item === 'string')
    ? [...values].sort(compareEn)
    : values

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
    {
      name: 'cordisx-artifact-sort-compat',
      enforce: 'post',
      generateBundle: {
        order: 'post',
        handler(_options, bundle) {
          const asset = bundle['artifact.json']
          if (asset?.type !== 'asset' || typeof asset.source !== 'string') return
          const manifest = JSON.parse(asset.source) as Record<string, unknown>
          manifest.initialStyles = sortStringsEn(manifest.initialStyles)
          manifest.sharedImports = sortStringsEn(manifest.sharedImports)
          if (Array.isArray(manifest.files)) {
            manifest.files = manifest.files
              .map(entry => {
                if (entry === null || typeof entry !== 'object') return entry
                const file = { ...(entry as Record<string, unknown>) }
                for (const key of ['imports', 'dynamicImports', 'styles', 'assets'] as const) {
                  if (key in file) file[key] = sortStringsEn(file[key])
                }
                return file
              })
              .sort((left, right) => {
                const leftPath =
                  left !== null && typeof left === 'object' && typeof (left as { path?: unknown }).path === 'string'
                    ? (left as { path: string }).path
                    : ''
                const rightPath =
                  right !== null && typeof right === 'object' && typeof (right as { path?: unknown }).path === 'string'
                    ? (right as { path: string }).path
                    : ''
                return compareEn(leftPath, rightPath)
              })
          }
          asset.source = `${JSON.stringify(manifest, null, 2)}\n`
        },
      },
    },
  ],
}

export default config
