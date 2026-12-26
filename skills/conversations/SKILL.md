---
name: conversations
description: Organize CordisX Conversations (create/rename/delete custom groups, move chats, manage tags, pin/unpin chats and projects, set local display aliases, switch grouping mode) and manage unified sidebar hiding/display rules via the cordisx conversations CLI.
---

# Conversations

Use this skill to categorize, organize, and filter the CordisX Conversations sidebar without mutating native or remote runtime pinned/archived state.

All organization state and visibility rules live in `conversations-org-v1` (via `OwnerDocumentStore`), shared across Web Chat, desktop, CLI, and Skill:

- **Organization**: custom groups (`groups`), session group assignment (`groupId`), tags (`tags`), local pinning (`pinned` / `pinnedProjects`), local display alias (`customTitle`), and grouping mode (`groupMode`).
- **Unified visibility rules** (`sidebarRules: { mode, rules }`): scope (`__global__` or a `sectionId` like `__pinned__`), target, match, pattern, and action (`subgroup` to fold into `已隐藏`, `hide` to filter out completely, or `only` in global whitelist mode).
- Each sidebar group has a fixed `已隐藏` (`Hidden`) subgroup at the bottom that appears only when at least one session in that group is hidden (manually or by a `subgroup` rule). It defaults to collapsed and auto-expands during sidebar search.

## AI Organization Workflow

When the user asks in natural language to organize, categorize, clean up, or hide conversations:

1. **Inspect first**: run `cordisx task list --json` (titles, cwds, providers, models, devices) and `cordisx conversations status --json` (current groups, tags, pinned counts, and rules).
2. **Plan concise categories**: prefer reusing existing groups/tags (`group create --if-not-exists` / `tag list`). Avoid inventing too many tiny groups.
3. **Apply in batches**:
   - Create groups or move chats directly with `--create-group`.
   - Tag cross-cutting topics with `tag add` (supports multiple sessions and multiple `--tag` flags per call).
   - Pin important chats (`pin`) or projects (`pin-project`), and rename noisy titles locally (`rename`) without altering native session titles.
   - Add reusable `sidebarRules` (`rules add`) for recurring clutter (e.g., remote devices or `tmp` scratch chats).
4. **Summarize clearly**: report created/updated groups, moved/tagged/pinned counts, and any rules added.

## Organization Commands

```bash
# Inspect org state, groups, tags, pins, and rules
cordisx conversations status --json
cordisx conversations sections --json
cordisx conversations group list --json
cordisx conversations tag list --json

# Switch sidebar grouping mode (custom | project | model | runtime | tag)
cordisx conversations group-mode custom --json

# Manage custom groups (create / rename / delete)
cordisx conversations group create "Frontend" --if-not-exists --json
cordisx conversations group rename "Frontend" "Web UI" --json
cordisx conversations group delete "Web UI" --json

# Move one or more sessions into a group (auto-creating if needed) or back to Recent
cordisx conversations move "openai::id1" "openai::id2" --group "Frontend" --create-group --json
cordisx conversations move "openai::id1" --ungrouped --override-native --json

# Manage tags (add / remove / set)
cordisx conversations tag add "openai::id1" "openai::id2" --tag release --tag urgent --json
cordisx conversations tag remove "openai::id1" --tag urgent --json
cordisx conversations tag set "openai::id1" --tag backend --json
cordisx conversations tag set "openai::id1" --clear --json

# Pin / unpin sessions and projects locally
cordisx conversations pin "openai::id1" --json
cordisx conversations unpin "openai::id1" --override-native --json
cordisx conversations pin-project cordisxmono --json
cordisx conversations unpin-project cordisxmono --json

# Set or clear a local display alias (never mutates native title)
cordisx conversations rename "openai::id1" "Release Prep" --json
cordisx conversations rename "openai::id1" --clear --json

# Collapse / expand a single section or all groups
cordisx conversations collapse __pinned__ --json
cordisx conversations expand custom:grp-123 --json
cordisx conversations collapse-all --json
cordisx conversations expand-all --json

# Reorder sessions inside a section (explicit list or directional move)
cordisx conversations reorder --section custom:grp-123 "openai::id2" "openai::id1" --json
cordisx conversations reorder --section custom:grp-123 "openai::id2" --up --json
cordisx conversations reorder --section custom:grp-123 "openai::id2" --top --json

# Reorder top-level sidebar groups (Pinned stays fixed at top)
cordisx conversations reorder-sections --mode custom "native-group:game" "native-group:miniappmono" --json
cordisx conversations reorder-sections --mode custom "native-group:game" --up --json
cordisx conversations reorder-sections --mode custom "native-group:game" --top --json

# Local sidebar archive / restore (localOnly: true; does not mutate native runtime)
cordisx conversations archive "openai::id1" --title "Done chat" --json
cordisx conversations archived list --json
cordisx conversations restore "openai::id1" --json
```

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

## Hiding & Display Rule Commands

```bash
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

# Keep only sessions active in the last 7 days globally (exempts pinned sessions & running/waiting chats)
cordisx conversations rules add --global --target activity --match within_days --pattern 7 --action only --json

# Fold sessions inactive for more than 14 days into 已隐藏 globally (or inside one group)
cordisx conversations rules add --global --target activity --match older_than_days --pattern 14 --action subgroup --json
cordisx conversations rules add --section "custom:grp-123" --target activity --match older_than_days --pattern 7 --action subgroup --json

# Keep only sessions active in the last 7 days inside one specific group (works even in blacklist mode)
cordisx conversations rules add --section "native-group:work" --target activity --match within_days --pattern 7 --action only --json

# Enable, disable, remove, or clear rules
cordisx conversations rules disable --id <ruleId> --json
cordisx conversations rules enable --id <ruleId> --json
cordisx conversations rules remove --id <ruleId> --json
cordisx conversations rules clear --section __pinned__ --json
cordisx conversations rules clear --global --json
cordisx conversations rules clear --all --json
```

## Rule Schema

- `--target`: `group` (`--global` only, `hide`/`only` only) | `device` | `title` | `cwd` | `runtime` | `provider` | `model` | `activity`.
- `--match`:
  - `remote` | `local` (`--target device` only, no `--pattern`).
  - `within_days` | `older_than_days` (`--target activity` only; `--pattern <days>` must be a strict positive integer `1`–`3650`).
  - `contains` | `prefix` | `exact` | `regex` (text targets).
- `--action`: `subgroup` (move to `已隐藏`) | `hide` (filter out completely) | `only` (inclusion filter — allowed on global `activity` rules and any scoped rule even when global mode is `blacklist`).
- Activity recency semantics:
  - Uses `max(updatedAt, createdAt)` and treats currently running / awaiting-approval sessions as active (`within_days` matches, `older_than_days` never matches).
  - Global `--target activity` rules never hide or fold sessions inside `置顶` (`__pinned__`); add a scoped rule with `--section __pinned__` to filter pinned chats explicitly.
- Protected groups: built-in default groups (`置顶`/`Pinned`, `项目`/`Project` root, `最近`/`Recent`, `无标签`/`Untagged`, and unassigned fallback buckets such as `project:`/`runtime:`) and the `已隐藏`/`Hidden` subgroup (`*::__hidden__`) cannot be hidden as groups or targeted as hidden-subgroup scopes. Individual sessions inside `置顶` or `最近` can still be hidden into `已隐藏`.

## Notes

- All mutations use `OwnerDocumentStore` CAS retries against `conversations-org-v1` and preserve unknown fields, so they are safe alongside a running CordisX service.
- Pass `--profile <id>` to target a non-default CordisX profile.
- Never archive, unpin, or delete a session **natively** on the runtime when the user only asked to organize or hide it in the sidebar. `cordisx conversations archive` only writes a local sidebar archive record (`localOnly: true`); destructive native operations (native delete/archive/rename/fork) always require explicit user request/confirmation.
