---
name: conversations
description: Manage unified CordisX Conversations sidebar hiding, display rules (global or per-group, subgroup or complete filter, blacklist/whitelist mode), and manual session hiding via the cordisx conversations CLI.
---

# Conversations

Use this skill to organize the CordisX Conversations sidebar without mutating native or remote runtime pinned/archived state.

All sidebar visibility rules now live in ONE unified server-backed model (`sidebarRules: { mode, rules }` in `conversations-org-v1`), shared across Web Chat, desktop, CLI, and Skill:

- Each rule has a **scope** (`__global__` for all groups, or a specific `sectionId` like `__pinned__`), **target**, **match**, **pattern**, and **action** (`subgroup` to fold into `已隐藏`, `hide` to filter out completely, or `only` in global whitelist mode).
- Each sidebar group has a fixed `已隐藏` (`Hidden`) subgroup at the bottom that appears only when at least one session in that group is hidden (manually or by a `subgroup` rule). It defaults to collapsed and auto-expands during sidebar search.
- Legacy `sectionHideRules` documents and legacy browser `localStorage` display rules are automatically migrated into `sidebarRules`.

## Precedence Rules

Per-session `hidden` flag (for the `已隐藏` subgroup):

1. `hidden: true` — manually hidden into `已隐藏`.
2. `hidden: false` — explicitly shown, overriding matching `subgroup` rules.
3. omitted (`undefined`) — follows enabled `action: "subgroup"` rules for `__global__` or the section.

## Canonical Scopes

| Scope / Group Kind  | `scope` / `sectionId` Format         | Example                      |
| ------------------- | ------------------------------------ | ---------------------------- |
| Global (all groups) | `__global__`                         | `__global__`                 |
| Pinned              | `__pinned__`                         | `__pinned__`                 |
| Custom group        | `custom:<groupId>`                   | `custom:grp-123`             |
| Recent / ungrouped  | `custom:`                            | `custom:`                    |
| Native group        | `native-group:<lowercase-name>`      | `native-group:game`          |
| Project             | `project:<lowercase-name>`           | `project:cordisxmono`        |
| Runtime             | `runtime:<runtimeId>`                | `runtime:codex-local`        |
| Model               | `model:["<providerId>","<modelId>"]` | `model:["openai","gpt-5.4"]` |
| Tag                 | `tag:<tagName>`                      | `tag:release`                |

## Quick Commands

```bash
# Inspect current rules mode, totals, and hidden sessions
cordisx conversations status --json

# List __global__ + known sections with rule counts
cordisx conversations sections --json

# Manually hide / unhide a session
cordisx conversations hide "openai::01a27e3d-b149-7541-a0b1-900ae81ebd30" --json
cordisx conversations unhide "openai::01a27e3d-b149-7541-a0b1-900ae81ebd30" --json
cordisx conversations unhide "mesh:yijie-mac:openai::abc" --override --json
cordisx conversations unhide-all --all --json

# Toggle a global exact group hide/whitelist rule
cordisx conversations hide-group "tmp" --json

# Switch global filter mode (blacklist | whitelist)
cordisx conversations rules mode blacklist --json
cordisx conversations rules mode whitelist --json

# List rules (all, global, or specific section)
cordisx conversations rules list --json
cordisx conversations rules list --global --json
cordisx conversations rules list --section __pinned__ --json

# Fold all remote Mesh devices into 已隐藏 inside Pinned (置顶)
cordisx conversations rules add --section __pinned__ --target device --match remote --action subgroup --json

# Completely hide a specific group globally
cordisx conversations rules add --global --target group --match exact --pattern tmp --action hide --json

# Hide sessions matching a title regex inside Recent (最近)
cordisx conversations rules add --section "custom:" --target title --match regex --pattern "^tmp|scratch" --action subgroup --json

# Enable, disable, remove, or clear rules
cordisx conversations rules disable --id <ruleId> --json
cordisx conversations rules enable --id <ruleId> --json
cordisx conversations rules remove --id <ruleId> --json
cordisx conversations rules clear --section __pinned__ --json
cordisx conversations rules clear --global --json
cordisx conversations rules clear --all --json
```

## Rule Schema

- `--target`: `group` (`--global` only, `hide`/`only` only) | `device` | `title` | `cwd` | `runtime` | `provider` | `model`.
- `--match`: `remote` | `local` (`--target device` only, no `--pattern`) | `contains` | `prefix` | `exact` | `regex`.
- `--action`: `subgroup` (move to `已隐藏`) | `hide` (filter out completely) | `only` (global whitelist match).
- Protected groups: built-in default groups (`置顶`/`Pinned`, `项目`/`Project` root, `最近`/`Recent`, `无标签`/`Untagged`, and unassigned fallback buckets such as `project:`/`runtime:`) and the `已隐藏`/`Hidden` subgroup (`*::__hidden__`) cannot be hidden as groups or targeted as hidden-subgroup scopes. Individual sessions inside `置顶` or `最近` can still be hidden into `已隐藏`.

## Notes

- All mutations use `OwnerDocumentStore` CAS retries against `conversations-org-v1` and preserve unknown fields, so they are safe alongside a running CordisX service.
- Pass `--profile <id>` to target a non-default CordisX profile.
- Never archive, unpin, or delete a session natively when the user only asked to hide it in the sidebar.
