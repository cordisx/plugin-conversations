import { useMemo } from 'cordisx/react'
import { MarkdownViewer } from 'cordisx/ui'
import type { CordisXTaskContentItem } from 'cordisx/contracts'
import type { Copy } from './locales.js'
import { canRenderMessageMarkdown } from './message-markdown.js'

export function MessageContent({ text, literal, t }: { text: string; literal: boolean; t: Copy }) {
  const markdown = useMemo(() => !literal && canRenderMessageMarkdown(text), [text, literal])
  return (
    <div className='cx-chat-bubble'>
      {markdown
        ? <MarkdownViewer source={text} />
        : <span className='cx-chat-original'>{text || t('nontext.item')}</span>}
    </div>
  )
}

export function ProjectedActivity({ item, t }: { item: CordisXTaskContentItem; t: Copy }) {
  if (item.kind === 'tool' && item.text) {
    return (
      <details className='cx-chat-activity' open>
        <summary>{t('tool.event')}</summary>
        <pre className='cx-chat-original'>{item.text}</pre>
      </details>
    )
  }
  return (
    <p className='cx-chat-caption'>
      {t(item.kind === 'reasoning' ? 'reasoning.event' : item.kind === 'tool' ? 'tool.event' : 'nontext.item')}
    </p>
  )
}
