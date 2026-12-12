import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('brand-icons delegates Antigravity runtime and AGY provider to Host BrandIcon with official fallbacks', async () => {
  const src = await readFile(new URL('../src/brand-icons.tsx', import.meta.url), 'utf8')

  // Never hand-draw a generic 4-point sparkle for Antigravity.
  assert.doesNotMatch(src, /M8 1\.5L9\.8 6\.2L14\.5 8/u)

  // Antigravity runtime must delegate to HostBrandIcon before falling back (not short-circuiting ahead of Host).
  const runtimeBody = src.slice(
    src.indexOf('export function RuntimeGlyph'),
    src.indexOf('export function ProviderGlyph'),
  )
  const hostIdx = runtimeBody.indexOf('resolveHostBrandIcon()')
  const fallbackIdx = runtimeBody.indexOf('<AntigravityFallbackIcon')
  assert.ok(hostIdx > 0, 'RuntimeGlyph must resolve HostBrandIcon')
  assert.ok(fallbackIdx > hostIdx, 'AntigravityFallbackIcon must only run when HostBrandIcon is unavailable')

  // Official LobeHub Antigravity arch path and Google multicolor G fallback are present.
  assert.match(src, /M21\.751 22\.607c1\.34 1\.005 3\.35\.335/u)
  assert.match(src, /#4285F4/u)
  assert.match(src, /#34A853/u)
  assert.match(src, /#FBBC05/u)
  assert.match(src, /#EB4335/u)

  // Known provider IDs include all AGY / Antigravity identifiers.
  for (const id of ['agy', 'agy-local', 'agy-native', 'antigravity', 'native:agy']) {
    assert.match(src, new RegExp(`'${id}'`, 'u'), `KNOWN_PROVIDER_IDS should include ${id}`)
  }

  // ProviderGlyph falls back to GoogleBrandIcon for AGY / Google providers when HostBrandIcon is absent.
  assert.match(src, /isGoogleOrAgyProvider\(providerId\)\) return <GoogleBrandIcon \/>/u)
})
