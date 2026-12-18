import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

async function loadRuntimeTargets() {
  const source = await readFile(new URL('../src/runtime-targets.ts', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  return await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)
}

function makeTarget(overrides = {}) {
  return {
    runtimeId: 'codex',
    runtimeLabel: 'Codex',
    serviceId: 'openai',
    serviceLabel: 'OpenAI',
    model: {
      contract: 'cordisx.platform-model/v1',
      schemaVersion: 1,
      hostId: 'codex-local:openai',
      ref: { providerId: 'openai', modelId: 'gpt-5.4' },
      label: 'GPT-5.4',
    },
    ...overrides,
  }
}

test('resolveCreateWorkspace distinguishes local, connected paired SSH, invalid remote, and disconnected remote honestly', async () => {
  const rt = await loadRuntimeTargets()

  const localValid = rt.resolveCreateWorkspace({
    localCwd: '/Users/dev/project',
    target: makeTarget(),
    hasRuntimeCatalog: true,
  })
  assert.deepEqual(localValid, {
    kind: 'local',
    cwd: '/Users/dev/project',
    editable: true,
    valid: true,
  })

  const sshTarget = makeTarget({
    serviceId: 'ssh-codex-abc',
    serviceLabel: 'openai · Prod Box',
    workspace: { kind: 'ssh', cwd: '/srv/app' },
    model: {
      contract: 'cordisx.platform-model/v1',
      schemaVersion: 1,
      hostId: 'ssh-codex-abc',
      ref: { providerId: 'ssh-codex-abc', modelId: 'gpt-5.4' },
      label: 'GPT-5.4',
    },
  })
  const sshValid = rt.resolveCreateWorkspace({
    localCwd: '/Users/dev/project',
    target: sshTarget,
    hasRuntimeCatalog: true,
  })
  assert.deepEqual(sshValid, {
    kind: 'ssh',
    cwd: '/srv/app',
    editable: false,
    valid: true,
  })

  const malformed = rt.resolveCreateWorkspace({
    localCwd: '/Users/dev/project',
    target: makeTarget({ workspace: { kind: 'ssh', cwd: 'relative/path' } }),
    hasRuntimeCatalog: true,
  })
  assert.deepEqual(malformed, {
    kind: 'invalid-remote',
    cwd: '',
    editable: false,
    valid: false,
  })

  // When a previously selected SSH target disconnects from runtimeTargets, do not silently fall back to local,
  // including when it was the only target in the catalog (hasRuntimeCatalog: false).
  for (const hasRuntimeCatalog of [true, false]) {
    const disconnected = rt.resolveCreateWorkspace({
      localCwd: '/Users/dev/project',
      target: undefined,
      hasRuntimeCatalog,
      disconnectedRemoteCwd: '/srv/app',
    })
    assert.deepEqual(disconnected, {
      kind: 'disconnected-remote',
      cwd: '/srv/app',
      editable: false,
      valid: false,
    })
  }
})

test('collectPairedSshWorkspaces and pickInitialLocalCwd never fabricate remotes or leak remote cwds into local drafts', async () => {
  const rt = await loadRuntimeTargets()
  const localTarget = makeTarget()
  const sshTarget = makeTarget({
    serviceId: 'ssh-codex-1',
    serviceLabel: 'openai · Build Server',
    workspace: { kind: 'ssh', cwd: '/opt/build' },
    model: {
      contract: 'cordisx.platform-model/v1',
      schemaVersion: 1,
      hostId: 'ssh-codex-1',
      ref: { providerId: 'ssh-codex-1', modelId: 'gpt-5.4' },
      label: 'GPT-5.4',
    },
  })
  const invalidSshTarget = makeTarget({
    serviceId: 'ssh-codex-bad',
    serviceLabel: 'openai · Bad',
    workspace: { kind: 'ssh', cwd: '/opt/bad\nrm' },
    model: {
      contract: 'cordisx.platform-model/v1',
      schemaVersion: 1,
      hostId: 'ssh-codex-bad',
      ref: { providerId: 'ssh-codex-bad', modelId: 'gpt-5.4' },
      label: 'GPT-5.4',
    },
  })

  assert.equal(rt.collectPairedSshWorkspaces([localTarget, invalidSshTarget]).length, 0)
  const options = rt.collectPairedSshWorkspaces([localTarget, sshTarget, invalidSshTarget])
  assert.equal(options.length, 1)
  assert.equal(options[0].cwd, '/opt/build')
  assert.equal(options[0].hostId, 'ssh-codex-1')

  const pickedLocal = rt.pickInitialLocalCwd(
    [
      {
        ref: { providerId: 'ssh-codex-1', remoteSessionId: 's-remote' },
        hostId: 'ssh-codex-1',
        cwd: '/opt/build',
        model: { providerId: 'ssh-codex-1', modelId: 'gpt-5.4' },
      },
      {
        ref: { providerId: 'openai', remoteSessionId: 's-local' },
        hostId: 'codex-local:openai',
        cwd: '/Users/dev/local-repo',
        model: { providerId: 'openai', modelId: 'gpt-5.4' },
      },
    ],
    { providerId: 'ssh-codex-1', remoteSessionId: 's-remote' },
    [localTarget, sshTarget],
  )
  assert.equal(pickedLocal, '/Users/dev/local-repo')
})

test('WorkspacePicker uses distinct icons, accessible labels, narrowed trigger, and honest disconnected-remote state', async () => {
  const picker = await readFile(new URL('../src/workspace-picker.tsx', import.meta.url), 'utf8')
  const composer = await readFile(new URL('../src/create-composer.tsx', import.meta.url), 'utf8')
  const workspaceCtrl = await readFile(new URL('../src/use-create-workspace.ts', import.meta.url), 'utf8')
  const css = await readFile(new URL('../src/composer-settings.css', import.meta.url), 'utf8')

  // Narrowed trigger omits wide 'Local' badge text and displays accurate leftmost icons per real state.
  assert.doesNotMatch(picker, /cx-cwd-kind-badge/u)
  assert.match(
    picker,
    /workspace\.kind === 'local'\s*\?\s*'folder'\s*:\s*workspace\.kind === 'ssh'\s*\?\s*'host:link'\s*:\s*'host:warning'/u,
  )
  assert.match(picker, /className='cx-cwd-icon-wrap'[\s\S]*?role='img'[\s\S]*?aria-label=\{workspaceKindLabel\}/u)
  assert.match(picker, /workspace\.kind === 'disconnected-remote'/u)
  assert.match(picker, /workspace\.ssh\.disconnected/u)

  // Create composer tracks last selected paired SSH target so unexpected disconnect never silently executes locally.
  assert.match(composer, /lastRemoteSelectionRef/u)
  assert.match(`${composer}\n${workspaceCtrl}`, /disconnectedRemoteCwd/u)

  // Stylesheet highlights invalid/disconnected remote workspace icons with theme danger token.
  assert.match(css, /\[data-workspace-kind="disconnected-remote"\] \.cx-cwd-icon/u)
  assert.match(css, /max-width: min\(13\.5rem, 100%\)/u)
})
