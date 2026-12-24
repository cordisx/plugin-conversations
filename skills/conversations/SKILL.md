---
name: conversations
description: Manage CordisX Conversations sidebar hiding and per-group hide rules (hide/unhide sessions, configure device/title/cwd/runtime/provider/model auto-hide rules per group) via the cordisx conversations CLI.
---

# Conversations

Use this skill to organize the CordisX Conversations sidebar locally without modifying native or remote runtime pinned/archived state.

Each sidebar group (such as `置顶`, custom groups, project groups, `最近`, runtime/model/tag groups) has a fixed `已隐藏` (`Hidden`) subgroup at the bottom that:

- Appears only when at least one session in that group is hidden (manually or by rule).
- Defaults to collapsed and auto-expands during sidebar search.
- Syncs live to open Web Chat tabs within ~250ms through `conversations-org-v1` (`cordisx.owner-documents/v1`).

## Precedence Rules

Per-session `hidden` flag (in `conversations-org-v1`):

1. `hidden: true` — manually hidden in every group it belongs to (unless unhidden).
2. `hidden: false` — explicitly shown, overriding matching per-group hide rules.
3. omitted (`undefined`) — follows the section's `sectionHideRules`.

## Canonical Section IDs

| Group Kind         | `sectionId` Format                   | Example                      |
| ------------------ | ------------------------------------ | ---------------------------- |
| Pinned             | `__pinned__`                         | `__pinned__`                 |
| Custom group       | `custom:<groupId>`                   | `custom:grp-123`             |
| Recent / ungrouped | `custom:`                            | `custom:`                    |
| Native group       | `native-group:<lowercase-name>`      | `native-group:game`          |
| Project            | `project:<lowercase-name>`           | `project:cordisxmono`        |
| Runtime            | `runtime:<runtimeId>`                | `runtime:codex-local`        |
| Model              | `model:["<providerId>","<modelId>"]` | `model:["openai","gpt-5.4"]` |
| Tag                | `tag:<tagName>`                      | `tag:release`                |

Run `cordisx conversations sections --json` to inspect currently configured custom groups and active rule sections.

## Quick Commands

```bash
# Inspect current hide rules and manually hidden/shown session counts
cordisx conversations status --json

# List canonical section IDs (custom groups + sections with rules)
cordisx conversations sections --json

# Manually hide / unhide a session (accepts "<providerId>::<remoteSessionId>" or bare "<remoteSessionId>")
cordisx conversations hide "openai::01a27e3d-b149-7541-a0b1-900ae81ebd30" --json
cordisx conversations unhide "openai::01a27e3d-b149-7541-a0b1-900ae81ebd30" --json

# Force a session visible even when a per-group rule matches it (sets hidden=false)
cordisx conversations unhide "mesh:yijie-mac:openai::abc" --override --json

# Clear manual hidden flags globally (or for a single section with existing rule cleanup)
cordisx conversations unhide-all --all --json

# Manage per-group hide rules
cordisx conversations rules list --json
cordisx conversations rules list --section __pinned__ --json

# Hide all remote Mesh devices inside Pinned (置顶)
cordisx conversations rules add \
  --section __pinned__ \
  --target device \
  --match remote \
  --json

# Hide a specific device (e.g. yijie-mac) inside Pinned
cordisx conversations rules add \
  --section __pinned__ \
  --target device \
  --match exact \
  --pattern yijie-mac \
  --json

# Hide sessions matching a title regex inside Recent (最近)
cordisx conversations rules add \
  --section "custom:" \
  --target title \
  --match regex \
  --pattern "^tmp|scratch" \
  --json

# Enable, disable, remove, or clear rules
cordisx conversations rules disable --section __pinned__ --id <ruleId> --json
cordisx conversations rules enable --section __pinned__ --id <ruleId> --json
cordisx conversations rules remove --section __pinned__ --id <ruleId> --json
cordisx conversations rules clear --section __pinned__ --json
```

## Rule Schema

Supported `--target` values:

- `device` — Mesh node ID, display name, or `local` (supports `remote` / `local` match modes with no `--pattern`).
- `title` — Custom display alias or native chat title.
- `cwd` — Working directory path.
- `runtime` — Runtime ID or label (e.g. `codex-local`, `agy`).
- `provider` — Provider ID or host ID.
- `model` — Model ID.

Supported `--match` values:

- `remote`, `local` — valid only for `--target device` (no `--pattern` required).
- `contains`, `prefix`, `exact`, `regex` — case-insensitive matching against `--pattern` (max 200 chars).

## Notes

- All mutations use `OwnerDocumentStore` CAS retries against `conversations-org-v1` and preserve unknown fields, so they are safe alongside a running CordisX service.
- Pass `--profile <id>` if managing a non-default CordisX profile.
- Never archive, unpin, or delete a session natively when the user only asked to hide it in the sidebar.
