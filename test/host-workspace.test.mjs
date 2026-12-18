import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

async function loadHostWorkspace(mockUiExportSource) {
  const uiModule = `data:text/javascript;base64,${Buffer.from(mockUiExportSource).toString('base64')}`
  const source = await readFile(new URL('../src/host-workspace.ts', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText.replaceAll("'cordisx/ui'", `'${uiModule}'`)
  return await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
}

test('resolves WorkspaceColumns safely across Hosts with and without the component', async () => {
  const withoutColumns = await loadHostWorkspace('export const Button = () => null;')
  assert.equal(withoutColumns.resolveWorkspaceColumns(), undefined)

  const withColumns = await loadHostWorkspace('export function WorkspaceColumns() { return null }')
  assert.equal(typeof withColumns.resolveWorkspaceColumns(), 'function')
})

test('manages generation-scoped header commands, availability, unmount cleanup, and disposal', async () => {
  const { createWebChatHeaderBridge } = await loadHostWorkspace('export function WorkspaceColumns() { return null }')
  const active = new Map()
  const commands = {
    register(metadata, handler) {
      assert.ok(!active.has(metadata.id), `duplicate command registration: ${metadata.id}`)
      active.set(metadata.id, { metadata, handler })
      return () => {
        active.delete(metadata.id)
      }
    },
  }

  const bridge = createWebChatHeaderBridge(commands)
  assert.equal(active.size, 0)

  let searches = 0
  let creates = 0
  const unbindFirst = bridge.bind({
    toggleSearch: () => {
      searches += 1
    },
    openCreate: () => {
      creates += 1
    },
  })
  assert.deepEqual([...active.keys()], ['toggle-search'])
  assert.equal(active.get('toggle-search').metadata.icon, 'host:search')

  active.get('toggle-search').handler()
  assert.equal(searches, 1)

  bridge.setCanCreate(true)
  assert.deepEqual([...active.keys()], ['toggle-search', 'new-chat'])
  assert.equal(active.get('new-chat').metadata.icon, 'host:new')
  active.get('new-chat').handler()
  assert.equal(creates, 1)

  bridge.setCanCreate(false)
  assert.deepEqual([...active.keys()], ['toggle-search'])

  bridge.setCanCreate(true)
  assert.deepEqual([...active.keys()], ['toggle-search', 'new-chat'])

  // Re-binding replaces active handlers; unbinding the superseded token must not tear down the current mount.
  let secondSearches = 0
  const unbindSecond = bridge.bind({
    toggleSearch: () => {
      secondSearches += 1
    },
    openCreate: () => {},
  })
  unbindFirst()
  assert.deepEqual([...active.keys()], ['toggle-search', 'new-chat'])
  active.get('toggle-search').handler()
  assert.equal(secondSearches, 1)

  // Unmounting the active page cleans up all registered commands.
  unbindSecond()
  assert.equal(active.size, 0)

  // Secondary overflow header commands and toggle-more-menu register and invoke cleanly when handlers are provided.
  const observedModes = []
  let archivedToggles = 0
  let refreshes = 0
  let moreToggles = 0
  const unbindExtended = bridge.bind({
    toggleSearch: () => {},
    toggleMoreMenu: () => {
      moreToggles += 1
    },
    setGroupMode: mode => observedModes.push(mode),
    toggleArchived: () => {
      archivedToggles += 1
    },
    refreshList: () => {
      refreshes += 1
    },
  })
  assert.ok(active.has('toggle-more-menu'))
  assert.ok(active.has('group-mode-project'))
  assert.ok(active.has('toggle-archived'))
  assert.ok(active.has('refresh-list'))
  active.get('toggle-more-menu').handler()
  active.get('group-mode-project').handler()
  active.get('toggle-archived').handler()
  active.get('refresh-list').handler()
  assert.equal(moreToggles, 1)
  assert.deepEqual(observedModes, ['project'])
  assert.equal(archivedToggles, 1)
  assert.equal(refreshes, 1)
  unbindExtended()
  assert.equal(active.size, 0)

  // Generation disposal cleans up any live commands and blocks subsequent binds.
  bridge.bind({ toggleSearch: () => {}, openCreate: () => {} })
  bridge.setCanCreate(true)
  assert.deepEqual([...active.keys()], ['toggle-search', 'new-chat'])
  bridge.dispose()
  assert.equal(active.size, 0)
  bridge.bind({ toggleSearch: () => {}, openCreate: () => {} })
  bridge.setCanCreate(true)
  assert.equal(active.size, 0)
})

test('manages settings page header reset command availability, async execution, unmount cleanup, and disposal', async () => {
  const { createSettingsHeaderBridge } = await loadHostWorkspace('export function WorkspaceColumns() { return null }')
  const active = new Map()
  const commands = {
    register(metadata, handler) {
      assert.ok(!active.has(metadata.id), `duplicate command registration: ${metadata.id}`)
      active.set(metadata.id, { metadata, handler })
      return () => {
        active.delete(metadata.id)
      }
    },
  }

  const bridge = createSettingsHeaderBridge(commands)
  assert.equal(active.size, 0)

  let resets = 0
  const unbindFirst = bridge.bind(async () => {
    resets += 1
  })
  // Not registered until personal overrides exist.
  assert.equal(active.size, 0)

  bridge.setCanReset(true)
  assert.deepEqual([...active.keys()], ['reset-settings-platform-defaults'])
  assert.equal(active.get('reset-settings-platform-defaults').metadata.icon, 'host:refresh')
  await active.get('reset-settings-platform-defaults').handler()
  assert.equal(resets, 1)

  bridge.setCanReset(false)
  assert.equal(active.size, 0)

  bridge.setCanReset(true)
  let secondResets = 0
  const unbindSecond = bridge.bind(async () => {
    secondResets += 1
  })
  unbindFirst()
  assert.deepEqual([...active.keys()], ['reset-settings-platform-defaults'])
  await active.get('reset-settings-platform-defaults').handler()
  assert.equal(secondResets, 1)

  unbindSecond()
  assert.equal(active.size, 0)

  bridge.bind(async () => {})
  bridge.setCanReset(true)
  assert.equal(active.size, 1)
  bridge.dispose()
  assert.equal(active.size, 0)
  bridge.bind(async () => {})
  bridge.setCanReset(true)
  assert.equal(active.size, 0)
})

test('list toolbar exposes single-row standard header, More menu with grouping submenu & archive row, no Row 2 bar, and zero Host DOM piercing', async () => {
  const source = await readFile(new URL('../src/list-toolbar.tsx', import.meta.url), 'utf8')
  const moreSource = await readFile(new URL('../src/sidebar-more-menu.tsx', import.meta.url), 'utf8')
  const css = await readFile(new URL('../src/list-toolbar.css', import.meta.url), 'utf8')
  assert.match(source, /event\.key === 'Escape'/u)
  assert.doesNotMatch(source, /aria-label=\{t\('search\.close'\)\}/u)
  assert.match(source, /aria-pressed=\{searchOpen \|\| hasActiveFilter\}/u)
  assert.match(source, /cx-list-active-filter/u)
  assert.match(source, /cx-archived-banner/u)
  assert.doesNotMatch(source, /role='tablist'|cx-list-toolbar/u)
  assert.match(source, /SidebarMoreMenu/u)
  assert.match(moreSource, /data-submenu-trigger='group-mode'/u)
  assert.match(moreSource, /data-more-submenu='group-mode'/u)
  assert.match(moreSource, /data-more-action='archived'/u)
  assert.match(css, /height: var\(--cx-header-height, 53px\)/u)
  assert.match(css, /var\(--cx-column-inset, 12px\)/u)
  assert.doesNotMatch(source, /cxr-header|data-manager-page-header/u)
  assert.doesNotMatch(moreSource, /cxr-header|data-manager-page-header/u)
})

test('create composer workspace selector lists authorized directories and paired SSH targets while keeping file pickers strictly for message attachments', async () => {
  const composerSource = await readFile(new URL('../src/create-composer.tsx', import.meta.url), 'utf8')
  const workspaceCtrlSource = await readFile(new URL('../src/use-create-workspace.ts', import.meta.url), 'utf8')
  const pickerSource = await readFile(new URL('../src/workspace-picker.tsx', import.meta.url), 'utf8')
  const pickerRowsSource = await readFile(new URL('../src/workspace-picker-rows.tsx', import.meta.url), 'utf8')
  const combined = `${composerSource}\n${workspaceCtrlSource}\n${pickerSource}\n${pickerRowsSource}`
  assert.match(combined, /collectLocalWorkspaces/u)
  assert.match(combined, /collectPairedSshWorkspaces/u)
  assert.match(pickerSource, /cx-workspace-trigger/u)
  assert.match(`${pickerSource}\n${pickerRowsSource}`, /workspace\.custom\.input/u)
  // Narrow workspace trigger omits wide 'local' badge/path text while preserving kind icon aria-label & full-path aria-label/title.
  assert.doesNotMatch(pickerSource, /cx-cwd-kind-badge|cx-workspace-path/u)
  assert.match(pickerSource, /className='cx-cwd-icon-wrap'[\s\S]*?role='img'[\s\S]*?aria-label=\{workspaceKindLabel\}/u)
  assert.match(
    pickerSource,
    /aria-label=\{workspaceTriggerAria\}[\s\S]*?title=\{workspaceTriggerPath \|\| t\('workspace\.choose'\)\}/u,
  )
  // Workspace picker never uses browser file or directory pickers.
  assert.doesNotMatch(pickerSource, /webkitdirectory|showDirectoryPicker|type=['"]file['"]/u)
  // Create composer never uses directory pickers; file input is bound strictly to filesController attachments.
  assert.doesNotMatch(composerSource, /webkitdirectory|showDirectoryPicker/u)
  assert.match(
    composerSource,
    /<input[\s\S]*?type='file'[\s\S]*?accept=\{filesController\.capability\.acceptAttr\}/u,
  )
})
