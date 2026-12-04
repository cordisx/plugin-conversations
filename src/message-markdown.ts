import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmFromMarkdown } from 'mdast-util-gfm'
import { gfm } from 'micromark-extension-gfm'
import type { Root, RootContent } from 'mdast'

/** Host MarkdownViewer permits media requests. Chat text must not initiate those requests. */
export function canRenderMessageMarkdown(text: string) {
  if (!text || text.length > 64_000) return false
  if (!text.includes('!') && !text.includes('<')) return true
  try {
    const root = fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] })
    const nodes: (Root | RootContent)[] = [root]
    while (nodes.length) {
      const node = nodes.pop()!
      if (node.type === 'html' || node.type === 'image' || node.type === 'imageReference') return false
      if ('children' in node) { for (const child of node.children) nodes.push(child) }
    }
    return true
  } catch {
    return false
  }
}
