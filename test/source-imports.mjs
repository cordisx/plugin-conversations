// Production imports use emitted .js paths. Resolve the corresponding TypeScript
// modules only inside this plugin's source tree when running Node's native tests.
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'

const sourceRoot = new URL('../src/', import.meta.url).href
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(sourceRoot) && /^\.\/[^/]+\.js$/u.test(specifier)) {
      const source = new URL(specifier.slice(0, -3) + '.ts', context.parentURL)
      if (existsSync(source)) return { url: source.href, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})
