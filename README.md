# Conversations for CordisX

Open **Conversations** in the Host sidebar. Choose a model from the connected provider's catalog and an absolute working directory, or open an existing chat. The provider and its session identifier stay together when you read, send, steer or stop a turn. Each action uses the Host's grants for the calling plugin.

## Sending and continuation

A message may include a plain-text annotation. During a turn you can steer or queue several messages. The queue advances when the preceding turn completes. A failure or interruption leaves the next message available for review. The page processes the queue while open and visible. Drafts, pending submissions and queued messages are stored in plugin-owned documents. A conflicting write from another window leaves a recoverable local edit.

A compatible Host can acknowledge an individual steering submission. You can continue chatting after acceptance. Confirmation in history requires a separately correlated user item. When the outcome is unknown, review the pending input and the chat before unlocking it. Unlocking never sends the message.

In the released 0.1.0 interface, to continue with another available model, open **Continue with another model** when idle. Review the last twelve completed user or assistant text items (up to 1,000 characters each) and your draft. Creating the destination leaves this text as an editable draft there. The original history remains in its original session. Tools, approvals and credentials do not transfer.

In the development interface, choose the runtime, configured model service, model and reasoning level separately. Sending applies an available change. Same-session model changes require native readback. Cross-runtime history transfer requires a Host continuation contract and an explicit disclosure. Until available the original chat and its draft stay in place. See the [maintainer acceptance guide](AGENTS.md#conversations-interface-and-acceptance).

## Message history and attachments

In the development build, short marks along the left edge of the conversation represent turns. Hover or focus a mark to preview the request and reply. Click, tap or press Enter to jump to that turn.

Hover or focus a message to reveal up to three common actions. Open the More menu or right-click the message for additional actions. To comment on a passage, select the text and use the floating action beside it. Open the comment count inside the composer to view the source passages, edit individual comments or remove them. Only the comments you keep are included when you send. You can copy a code block or reopen a previous user message as a new draft. If the composer already contains a draft or files, choose how to merge them before sending. Runtime history may display a tool's exit code, a compaction, or a failed turn, depending on what the runtime actually reported.

On compatible Hosts, use the attachment menu or paste an image directly. An idle session on a Host adapter with file transfer can send up to two UTF-8 text, PNG, or JPEG files—each up to 128 KiB, with a combined limit of 192 KiB. When the Host adapter provides image transfer, the composer lets you attempt sending images without requiring the model to declare image support, though transfer support does not guarantee that the service or model accepts images. When the Host or adapter does not provide image or file transfer—or when you switch to such a target—the composer keeps your staged files and draft and blocks sending rather than dropping attachments. Attachments are currently unsupported for queuing and across cross-runtime or cross-service continuation; running-turn steering with attachments is only available when the Host and runtime provide file steering. Staged file bytes stay in page memory only (never written to JSON drafts or plugin documents, as no public deletable binary staging contract exists), so leaving the chat, reloading, or unloading the plugin can lose unpersisted bytes, which must be reselected and are not restored from history (which records attachment counts only). If delivery status is uncertain, check the original turn before retrying.

## Source header v1

Place `@cordisx/message/1 ` followed by a JSON object on the first line. Start the body after LF. The object requires `source` and accepts `sender` and `chat`. Each identity has a stable `id` and an optional `label`. Scope sender and chat identifiers to their source. For example:

```text
@cordisx/message/1 {"source":{"id":"ade"},"sender":{"id":"alice-local","label":"Alice"},"chat":{"id":"review"}}
Ready to review.
```

```text
@cordisx/message/1 {"source":{"id":"feishu/work"},"sender":{"id":"u-17","label":"Alice"},"chat":{"id":"c-24","label":"Design"}}
The design is ready.
```

The label above the bubble includes IDs when display names differ. Use **Source labels** to change field order or hide the label in this chat. **Show original** reveals the complete text. Valid prefixed previews show the first nonblank body line as a chat title. Ordinary titles are displayed as received.

Use JSON escaping for quotes and backslashes. The header is limited to 4,096 UTF-16 code units before LF. A recognized identity field must use nonblank strings of at most 160 code units without control, format, line-separator or paragraph-separator characters. Unknown fields may extend the object. A malformed, oversized, unsupported-version or absent header renders verbatim. Headers are untrusted display data. Anyone may write one. They confer no identity, permissions, routing or tool access.

## Runtimes, models and tools

Choose an enabled runtime provider, model, and working directory. Available reasoning choices come from the selected model. On supported providers, an idle chat can switch models in place after runtime readback. Continuing on another runtime creates a separate session. Review the continuation draft before sending it to the destination model.

Local Codex can disable configured MCP servers or individual tools for a new chat. The Host review identifies stdio and HTTP servers. For an individual tool restriction, the Host checks that the server is connected, the catalog is complete, excluded tools are absent, and retained tools are present. To exclude every tool, disable the entire server. Unverified restrictions suspend execution. Built-in tools follow the native execution policy.

When the local AGY provider is enabled, the Host owns its processes, recovery, and cancellation. AGY can read files in the selected directory without prompting. The Host declines interactive tool approvals and does not supply MCP servers. This surface cannot restrict individual native tools or guarantee network isolation. Choose a working directory appropriate for the data the model may read.

Each runtime question belongs to the displayed chat and turn. Select an offered answer, enter custom text where supported, or explicitly skip. Secret questions display a redacted prompt and can be handled by the native client. Expired, closed, or already-handled requests cannot be submitted again.

Full functionality requires the [Protocol conversation extensions](https://github.com/cordisx/cordisx-protocol/pull/206) and a Host adapter implementing each operation. The beta.99 SDK is the build target. Released beta.99 Hosts expose only their available operations. Conversations 0.1.0 was verified in an isolated preview of CordisX Host 0.1.0-beta.100 with the local Provider Fleet enabled. Protocol 0.1.0-beta.24 includes the contracts for session settings, input receipts, native question replies, and message origins. A service connection using a shared backend may provide only catalog, history and basic turn operations. Tool selection does not install servers or grant additional permissions.

The interactive preview also depends on a Host build that implements the runtime catalog, reviewed context transfer, file inputs, history events, and session settings defined in the merged Protocol contract. The full preview requires versions beyond published plugin 0.1.0 and Host beta.100. Before changing settings or continuing a conversation across services, check the target model and session capabilities. [Protocol contract](https://github.com/cordisx/cordisx-protocol/tree/1237c1bcca69d69196e90e9780c051fc9df2bf2d/.agents/docs/platform-capabilities)

The first-line format and portable producer/reader are specified in [Message origin v1](https://github.com/cordisx/cordisx-protocol/blob/521a0351a55e14d45e81aed9411a2812bf00b021/.agents/docs/message-origin-v1.md). Chat displays Markdown and fenced code. Raw HTML, embedded media and malformed origin headers are shown as text. The public projection can expose tool activities, turn outcomes and pending questions. The released 0.1.0 composer sends text and annotations. Use the native interface for attachments on that release, detailed native tool approvals and omitted runtime content.

## Development and compatibility

Run `npm ci --include=dev`, `npm run check`, `npm run lint:css` and `npm run dev:dry-run`. The source entry is `src/plugin-conversations.tsx`. The package builds with the CordisX beta.99 SDK. Use an isolated development Host for live verification. The plugin requires a connected provider and its actual permissions. On Hosts without a usable exact-generation binding, a visible model may still be unavailable for creation or sending. A read-only Host may expose only the catalog or history.

See the [Chinese guide](README.zh-Hans.md).
