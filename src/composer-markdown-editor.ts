import type { ComponentProps, ComponentType } from 'cordisx/react'
import { MarkdownEditor, type MarkdownEditorProps } from 'cordisx/ui'
import type { MarkdownEditorInlineReplacementProps } from './inline-quote-tokens.js'

export type ComposerMarkdownEditorProps =
  & MarkdownEditorProps
  & MarkdownEditorInlineReplacementProps
  & {
    readonly maxLength?: number
    readonly embedded?: boolean
  }

/** Typed wrapper around `cordisx/ui` `MarkdownEditor` supporting inline replacements while degrading safely on older Hosts. */
export const ComposerMarkdownEditor = MarkdownEditor as unknown as ComponentType<
  ComponentProps<typeof MarkdownEditor> & MarkdownEditorInlineReplacementProps & {
    readonly maxLength?: number
    readonly embedded?: boolean
  }
>
