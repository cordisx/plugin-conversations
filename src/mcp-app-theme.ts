export type McpAppTheme = 'light' | 'dark'

const DEFAULT_FALLBACK_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; media-src data: blob:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/[\r\n\u0000]/gu, ' ')
    .replace(/&/gu, '&amp;')
    .replace(/"/gu, '&quot;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
}

/**
 * Safely prepend a strict `<meta http-equiv="Content-Security-Policy">` into MCP App HTML
 * before rendering inside `<iframe sandbox="allow-scripts allow-forms" srcdoc="...">`.
 *
 * Placement guarantees:
 * - Always injected before any executable tag (`<script>`, `<link>`, `<style>`, `<base>`, `<img>`, `<iframe>`).
 * - Placed as the first child of `<head>` when `<head>` precedes all executable tags.
 * - Otherwise prepended right after optional `<!doctype ...>` / `<html ...>` inside an explicit `<head>` opening.
 */
export function buildSandboxedMcpAppSrcDoc(html: string, cspHeader?: string): string {
  const effectiveCsp = (cspHeader ?? '').replace(/[\r\n\u0000]/gu, ' ').trim() || DEFAULT_FALLBACK_CSP
  const metaTag = `<meta http-equiv="Content-Security-Policy" content="${escapeHtmlAttr(effectiveCsp)}">`
  const headMatch = /<head(?:\s[^>]*)?>/iu.exec(html)
  const earlyTagMatch = /<(?:script|link|style|base|img|iframe|object|embed|svg)\b/iu.exec(html)

  if (headMatch && (!earlyTagMatch || headMatch.index < earlyTagMatch.index)) {
    const insertAt = headMatch.index + headMatch[0].length
    return `${html.slice(0, insertAt)}${metaTag}${html.slice(insertAt)}`
  }

  const htmlOpenMatch = /<html(?:\s[^>]*)?>/iu.exec(html)
  if (htmlOpenMatch && (!earlyTagMatch || htmlOpenMatch.index < earlyTagMatch.index)) {
    const insertAt = htmlOpenMatch.index + htmlOpenMatch[0].length
    return `${html.slice(0, insertAt)}<head>${metaTag}</head>${html.slice(insertAt)}`
  }

  const doctypeMatch = /^\s*<!doctype[^>]*>/iu.exec(html)
  if (doctypeMatch) {
    const insertAt = doctypeMatch[0].length
    return `${html.slice(0, insertAt)}${metaTag}${html.slice(insertAt)}`
  }

  return `${metaTag}${html}`
}

function readExplicitThemeAttr(el: Element | null | undefined): McpAppTheme | undefined {
  if (!el) return undefined
  for (const attr of ['data-cordisx-app-theme', 'data-theme', 'data-color-scheme']) {
    const value = el.getAttribute(attr)?.trim().toLowerCase()
    if (value === 'dark' || value === 'light') return value
  }
  return undefined
}

/** Detect active CordisX light/dark theme from DOM theme attributes, computed color-scheme, or prefers-color-scheme. */
export function detectCordisXTheme(element?: HTMLElement | null): McpAppTheme {
  if (typeof document !== 'undefined') {
    let cursor: Element | null = element ?? null
    while (cursor) {
      const explicit = readExplicitThemeAttr(cursor)
      if (explicit) return explicit
      cursor = cursor.parentElement
    }
    const rootAttr = readExplicitThemeAttr(document.documentElement) ?? readExplicitThemeAttr(document.body)
    if (rootAttr) return rootAttr
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const target = element ?? (typeof document !== 'undefined' ? document.documentElement : undefined)
    if (target) {
      const scheme = window.getComputedStyle(target).colorScheme?.trim().toLowerCase()
      if (scheme === 'dark') return 'dark'
      if (scheme === 'light') return 'light'
    }
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      if (window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark'
    } catch { /* Non-browser matchMedia stub. */ }
  }
  return 'light'
}

/**
 * Collect SEP-1865 standard `styles.variables` derived from live CordisX CSS custom properties
 * so MCP Apps using `applyHostStyleVariables` / `useHostStyles` blend seamlessly in Dark & Light themes.
 */
export function collectCordisXHostStyleVariables(
  element?: HTMLElement | null,
  theme: McpAppTheme = detectCordisXTheme(element),
): Readonly<Record<string, string>> {
  const isDark = theme === 'dark'
  const computed = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
    ? window.getComputedStyle(element ?? document.documentElement)
    : undefined
  const readVar = (name: string, fallback: string): string => {
    const raw = computed?.getPropertyValue(name)?.trim()
    return raw && raw.length > 0 ? raw : fallback
  }

  const bgPrimary = readVar('--cx-surface', isDark ? '#16191f' : '#ffffff')
  const bgSecondary = readVar('--cx-surface-raised', isDark ? '#1e222a' : '#f6f8fa')
  const bgTertiary = readVar('--cx-hover', isDark ? '#272c36' : '#eef1f5')
  const textPrimary = readVar('--cx-text', isDark ? '#edf0f4' : '#1b1f24')
  const textSecondary = readVar('--cx-muted', isDark ? '#9ca5b5' : '#57606a')
  const borderPrimary = readVar('--cx-border', isDark ? '#303642' : '#d0d7de')
  const primary = readVar('--cx-primary', isDark ? '#4582e6' : '#2667d4')
  const danger = readVar('--cx-danger', isDark ? '#de6670' : '#cf222e')
  const success = readVar('--cx-success', isDark ? '#46bf96' : '#1a7f37')
  const warning = readVar('--cx-warning', isDark ? '#e8935c' : '#9a6700')
  const focus = readVar('--cx-focus', primary)
  const fontSans = computed?.fontFamily?.trim() || 'system-ui, -apple-system, BlinkMacSystemFont, sans-serif'

  return {
    '--color-background-primary': bgPrimary,
    '--color-background-secondary': bgSecondary,
    '--color-background-tertiary': bgTertiary,
    '--color-background-inverse': textPrimary,
    '--color-background-info': isDark ? 'rgba(69, 130, 230, 0.16)' : 'rgba(38, 103, 212, 0.1)',
    '--color-background-danger': isDark ? 'rgba(222, 102, 112, 0.16)' : 'rgba(207, 34, 46, 0.1)',
    '--color-background-success': isDark ? 'rgba(70, 191, 150, 0.16)' : 'rgba(26, 127, 55, 0.1)',
    '--color-background-warning': isDark ? 'rgba(232, 147, 92, 0.16)' : 'rgba(154, 103, 0, 0.1)',
    '--color-text-primary': textPrimary,
    '--color-text-secondary': textSecondary,
    '--color-text-tertiary': textSecondary,
    '--color-text-inverse': bgPrimary,
    '--color-text-info': primary,
    '--color-text-danger': danger,
    '--color-text-success': success,
    '--color-text-warning': warning,
    '--color-border-primary': borderPrimary,
    '--color-border-secondary': borderPrimary,
    '--color-border-info': primary,
    '--color-border-danger': danger,
    '--color-border-success': success,
    '--color-border-warning': warning,
    '--color-ring-primary': focus,
    '--color-ring-info': primary,
    '--color-ring-danger': danger,
    '--color-ring-success': success,
    '--color-ring-warning': warning,
    '--font-sans': fontSans,
  }
}

/** Observe live theme changes across CordisX theme roots and OS color-scheme media query. */
export function observeCordisXTheme(
  element: HTMLElement | null,
  onChange: (theme: McpAppTheme) => void,
): () => void {
  let current = detectCordisXTheme(element)
  const check = () => {
    const next = detectCordisXTheme(element)
    if (next !== current) {
      current = next
      onChange(next)
    }
  }

  const cleanups: Array<() => void> = []
  if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
    const observer = new MutationObserver(check)
    const attrFilter = ['data-cordisx-app-theme', 'data-theme', 'data-color-scheme', 'class', 'style']
    const targets = new Set<Element>()
    targets.add(document.documentElement)
    if (document.body) targets.add(document.body)
    let cursor: Element | null = element
    while (cursor) {
      if (readExplicitThemeAttr(cursor) !== undefined) targets.add(cursor)
      cursor = cursor.parentElement
    }
    for (const target of targets) {
      observer.observe(target, { attributes: true, attributeFilter: attrFilter })
    }
    cleanups.push(() => observer.disconnect())
  }

  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      const mql = window.matchMedia('(prefers-color-scheme: dark)')
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', check)
        cleanups.push(() => mql.removeEventListener('change', check))
      }
    } catch { /* Ignore non-standard matchMedia implementations. */ }
  }

  return () => {
    for (const fn of cleanups) fn()
  }
}
