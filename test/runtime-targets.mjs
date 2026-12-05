import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  collectLocalWorkspaces,
  collectPairedSshWorkspaces,
  fetchRuntimeTargets,
  findTargetForModel,
  mergeRuntimeTargetModels,
  pairedSshWorkspace,
  pickDefaultTarget,
  pickInitialLocalCwd,
  pickTargetForLocalWorkspace,
  pickTargetForPairedSshWorkspace,
  resolveCreateWorkspace,
  resolveSessionRuntime,
  workspaceDisplayName,
} from '../src/runtime-targets.ts'

const model = (providerId, modelId, hostId, isDefault = false) => ({ ref: { providerId, modelId }, hostId, isDefault })
const target = (runtimeId, serviceId, m) => ({
  runtimeId,
  runtimeLabel: runtimeId,
  serviceId,
  serviceLabel: serviceId,
  model: m,
})
const codex = target('codex', 'openai', model('openai', 'one', 'h'))
const agy = target('agy', 'native:agy', model('agy-local', 'two', 'h2', true))

test('a missing, failed or older runtime catalog leaves the existing model list intact', async () => {
  assert.equal(await fetchRuntimeTargets({ models: {} }), undefined)
  assert.equal(await fetchRuntimeTargets({ models: { listRuntimeTargets: async () => ({ ok: false }) } }), undefined)
  assert.deepEqual(
    await fetchRuntimeTargets({
      models: {
        listRuntimeTargets: async () => ({
          ok: true,
          value: { contract: 'cordisx.platform-runtime-catalog/v1', schemaVersion: 1, targets: [] },
        }),
      },
    }),
    [],
  )
  assert.deepEqual(mergeRuntimeTargetModels([codex.model], []), [codex.model])
})

test('runtime identity comes from exact model and host matches, including ambiguity', () => {
  assert.equal(findTargetForModel([codex, agy], agy.model.ref, agy.model.hostId), agy)
  assert.equal(findTargetForModel([codex, agy], agy.model.ref), undefined)
  assert.equal(findTargetForModel([agy, agy], agy.model.ref, agy.model.hostId), undefined)
  assert.equal(pickDefaultTarget([codex, agy]), agy)
})

test('catalog models merge by full identity without dropping existing models', () => {
  assert.deepEqual(mergeRuntimeTargetModels([codex.model], [codex, agy]), [codex.model, agy.model])
})

test('resolveSessionRuntime matches complete host/model identity and safely falls back on unknown or ambiguous runtimes', () => {
  const claude = target('claude-code', 'anthropic', model('anthropic', 'claude-sonnet-4', 'h-claude'))
  const dsh = target('dsh', 'deepseek', model('deepseek', 'deepseek-chat', 'h-dsh'))
  const agyExtra = target('agy', 'native:agy', model('agy-local', 'other', 'h2'))
  const targets = [codex, agy, agyExtra, claude, dsh]

  assert.deepEqual(resolveSessionRuntime(targets, { hostId: 'h', model: codex.model.ref }), {
    runtimeId: 'codex',
    runtimeLabel: 'codex',
  })
  assert.deepEqual(resolveSessionRuntime(targets, { hostId: 'h-claude', model: claude.model.ref }), {
    runtimeId: 'claude-code',
    runtimeLabel: 'claude-code',
  })
  assert.deepEqual(resolveSessionRuntime(targets, { hostId: 'h-dsh', model: dsh.model.ref }), {
    runtimeId: 'dsh',
    runtimeLabel: 'dsh',
  })
  assert.deepEqual(
    resolveSessionRuntime(targets, { hostId: 'h2', model: { providerId: 'agy-local', modelId: 'retired-model' } }),
    { runtimeId: 'agy', runtimeLabel: 'agy' },
  )
  assert.equal(
    resolveSessionRuntime(targets, { hostId: 'unknown-host', model: { providerId: 'openai', modelId: 'one' } }),
    undefined,
  )
  assert.equal(resolveSessionRuntime([], { hostId: 'h', model: codex.model.ref }), undefined)

  const ambiguous = [codex, target('claude-code', 'openai', model('openai', 'one', 'h'))]
  assert.equal(resolveSessionRuntime(ambiguous, { hostId: 'h', model: codex.model.ref }), undefined)
})

test('a Host-issued runtime remains identifiable when its service or model catalog is unavailable', () => {
  const oldSession = {
    hostId: 'retained-host',
    model: { providerId: 'retired-provider', modelId: 'retired-model' },
    runtimeId: 'claude-code',
    runtimeLabel: 'Claude Code',
  }
  assert.deepEqual(resolveSessionRuntime([], oldSession), { runtimeId: 'claude-code', runtimeLabel: 'Claude Code' })
  assert.deepEqual(resolveSessionRuntime([codex], oldSession), {
    runtimeId: 'claude-code',
    runtimeLabel: 'Claude Code',
  })
})

test('paired SSH workspace displays and resolves exact remote cwd without overwriting or leaking local draft', async () => {
  const sshA = {
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex · SSH',
    serviceId: 'paired-remote-a',
    serviceLabel: 'Remote A',
    workspace: { kind: 'ssh', cwd: '/srv/paired-a/project space' },
    model: model('openai', 'gpt-5', 'ssh-host-a'),
  }
  const sshB = {
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex · SSH',
    serviceId: 'paired-remote-b',
    serviceLabel: 'Remote B',
    workspace: { kind: 'ssh', cwd: '/srv/paired-b/repo' },
    model: model('openai', 'gpt-5', 'ssh-host-b'),
  }
  const fetched = await fetchRuntimeTargets({
    models: {
      listRuntimeTargets: async () => ({
        ok: true,
        value: { contract: 'cordisx.platform-runtime-catalog/v1', schemaVersion: 1, targets: [codex, sshA, sshB] },
      }),
    },
  })
  assert.deepEqual(fetched?.[1]?.workspace, { kind: 'ssh', cwd: '/srv/paired-a/project space' })
  assert.deepEqual(pairedSshWorkspace(sshA), { kind: 'ssh', cwd: '/srv/paired-a/project space' })

  const localDraft = '/Users/alice/local-workspace'
  // Selecting paired SSH target uses exact remote cwd even when local draft is set or empty.
  assert.deepEqual(resolveCreateWorkspace({ localCwd: localDraft, target: sshA, hasRuntimeCatalog: true }), {
    kind: 'ssh',
    cwd: '/srv/paired-a/project space',
    editable: false,
    valid: true,
  })
  assert.deepEqual(resolveCreateWorkspace({ localCwd: '', target: sshA, hasRuntimeCatalog: true }), {
    kind: 'ssh',
    cwd: '/srv/paired-a/project space',
    editable: false,
    valid: true,
  })

  // Switching to another paired SSH target switches cleanly with zero residue from the first target.
  assert.deepEqual(resolveCreateWorkspace({ localCwd: localDraft, target: sshB, hasRuntimeCatalog: true }), {
    kind: 'ssh',
    cwd: '/srv/paired-b/repo',
    editable: false,
    valid: true,
  })

  // Switching back to a local runtime restores the untouched local draft, or empty invalid state if no draft existed.
  assert.deepEqual(resolveCreateWorkspace({ localCwd: localDraft, target: codex, hasRuntimeCatalog: true }), {
    kind: 'local',
    cwd: localDraft,
    editable: true,
    valid: true,
  })
  assert.deepEqual(resolveCreateWorkspace({ localCwd: '', target: codex, hasRuntimeCatalog: true }), {
    kind: 'local',
    cwd: '',
    editable: true,
    valid: false,
  })
})

test('negative SSH workspace cases: never infer SSH from labels, keep legacy contract without workspace, and fail closed on malformed workspace', () => {
  // Target whose labels/ids look SSH-like but omits workspace must follow legacy local contract.
  const spoofedLabelTarget = {
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex · SSH (/srv/spoofed)',
    serviceId: 'ssh://user@host:/srv/spoofed',
    serviceLabel: 'ssh://user@host:/srv/spoofed',
    model: model('openai', 'gpt-5', 'host-no-workspace'),
  }
  assert.equal(pairedSshWorkspace(spoofedLabelTarget), undefined)
  assert.deepEqual(
    resolveCreateWorkspace({ localCwd: '/Users/local', target: spoofedLabelTarget, hasRuntimeCatalog: true }),
    { kind: 'local', cwd: '/Users/local', editable: true, valid: true },
  )

  // Older Host without runtime catalog stays editable local contract.
  assert.deepEqual(resolveCreateWorkspace({ localCwd: '/Users/local', target: undefined, hasRuntimeCatalog: false }), {
    kind: 'local',
    cwd: '/Users/local',
    editable: true,
    valid: true,
  })
  assert.deepEqual(resolveCreateWorkspace({ localCwd: 'relative/path', target: undefined, hasRuntimeCatalog: false }), {
    kind: 'local',
    cwd: 'relative/path',
    editable: true,
    valid: false,
  })

  // Malformed workspace objects fail closed and never silently fall back to submitting localCwd.
  const malformedWorkspaces = [
    { kind: 'docker', cwd: '/srv/app' },
    { kind: 'ssh', cwd: 'relative/path' },
    { kind: 'ssh', cwd: 'C:\\Windows\\path' },
    { kind: 'ssh', cwd: '' },
    { kind: 'ssh', cwd: '   ' },
    { kind: 'ssh', cwd: '/srv/app\ninjected' },
    { kind: 'ssh', cwd: '/srv/app', host: 'remote.invalid', key: 'secret' },
    null,
  ]
  for (const workspace of malformedWorkspaces) {
    const broken = {
      runtimeId: 'codex-ssh',
      runtimeLabel: 'Codex · SSH',
      serviceId: 'remote',
      serviceLabel: 'Remote',
      workspace,
      model: model('openai', 'gpt-5', 'ssh-broken'),
    }
    assert.equal(pairedSshWorkspace(broken), undefined)
    assert.deepEqual(
      resolveCreateWorkspace({ localCwd: '/Users/local', target: broken, hasRuntimeCatalog: true }),
      { kind: 'invalid-remote', cwd: '', editable: false, valid: false },
    )
  }
})

test('pickInitialLocalCwd ignores paired remote SSH sessions and inherits only local session directories', () => {
  const sshTarget = {
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex · SSH',
    serviceId: 'remote-a',
    serviceLabel: 'Remote A',
    workspace: { kind: 'ssh', cwd: '/srv/remote-only' },
    model: model('openai', 'gpt-5', 'ssh-host-a'),
  }
  const remoteSession = {
    ref: { providerId: 'openai', remoteSessionId: 's-remote' },
    hostId: 'ssh-host-a',
    runtimeId: 'codex-ssh',
    cwd: '/srv/remote-only',
    model: sshTarget.model.ref,
  }
  const localSession = {
    ref: { providerId: 'openai', remoteSessionId: 's-local' },
    hostId: 'h',
    runtimeId: 'codex',
    cwd: '/Users/alice/local-repo',
    model: codex.model.ref,
  }

  // Even when the selected session is remote SSH, local cwd inherits the local session rather than /srv/remote-only.
  assert.equal(
    pickInitialLocalCwd([remoteSession, localSession], remoteSession.ref, [codex, sshTarget]),
    '/Users/alice/local-repo',
  )
  // When only remote SSH sessions exist, initial local cwd stays empty rather than copying remote cwd.
  assert.equal(
    pickInitialLocalCwd([remoteSession], remoteSession.ref, [codex, sshTarget]),
    '',
  )
  // Also skips remote session by runtimeId even before runtimeTargets finishes loading.
  assert.equal(
    pickInitialLocalCwd([remoteSession], remoteSession.ref, []),
    '',
  )
})

test('workspace selector catalog collects authorized local dirs and real paired SSH workspaces independently', () => {
  assert.equal(workspaceDisplayName('/Users/alice/projects/my-app'), 'my-app')
  assert.equal(workspaceDisplayName('/Users/alice/projects/my-app/'), 'my-app')
  assert.equal(workspaceDisplayName('/'), '/')
  assert.equal(workspaceDisplayName('C:\\work\\repo'), 'repo')
  assert.equal(workspaceDisplayName(''), '')

  const ssh1a = {
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex · SSH',
    serviceId: 'remote-openai',
    serviceLabel: 'Remote OpenAI',
    workspace: { kind: 'ssh', cwd: '/srv/lab/app' },
    model: model('remote-openai', 'gpt-5', 'ssh-host-1', true),
  }
  const ssh1b = {
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex · SSH',
    serviceId: 'remote-openai',
    serviceLabel: 'Remote OpenAI',
    workspace: { kind: 'ssh', cwd: '/srv/lab/app' },
    model: model('remote-openai', 'o4-mini', 'ssh-host-1'),
  }
  const ssh2 = {
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex · SSH',
    serviceId: 'remote-beta',
    serviceLabel: 'Remote Beta',
    workspace: { kind: 'ssh', cwd: '/srv/beta/repo' },
    model: model('remote-beta', 'gpt-5', 'ssh-host-2'),
  }
  const fakeSsh = {
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex · SSH (/srv/fake)',
    serviceId: 'fake',
    serviceLabel: 'ssh://fake:/srv/fake',
    model: model('fake', 'gpt-5', 'fake-host'),
  }
  const targets = [codex, agy, ssh1a, ssh1b, ssh2, fakeSsh]

  const sessions = [
    {
      ref: { providerId: 'remote-openai', remoteSessionId: 'r1' },
      hostId: 'ssh-host-1',
      runtimeId: 'codex-ssh',
      cwd: '/srv/lab/app',
      model: ssh1a.model.ref,
    },
    {
      ref: { providerId: 'openai', remoteSessionId: 'l1' },
      hostId: 'h',
      runtimeId: 'codex',
      cwd: '/Users/alice/app-a',
      model: codex.model.ref,
    },
    {
      ref: { providerId: 'openai', remoteSessionId: 'l2' },
      hostId: 'h',
      runtimeId: 'codex',
      cwd: '/Users/alice/app-b',
      model: codex.model.ref,
    },
    {
      ref: { providerId: 'openai', remoteSessionId: 'l3' },
      hostId: 'h',
      runtimeId: 'codex',
      cwd: '/Users/alice/app-a',
      model: codex.model.ref,
    },
    {
      ref: { providerId: 'openai', remoteSessionId: 'l4' },
      hostId: 'h',
      runtimeId: 'codex',
      cwd: 'relative/bad',
      model: codex.model.ref,
    },
  ]

  assert.deepEqual(collectLocalWorkspaces(sessions, targets), ['/Users/alice/app-a', '/Users/alice/app-b'])

  const paired = collectPairedSshWorkspaces(targets)
  assert.equal(paired.length, 2)
  assert.deepEqual(paired[0], {
    id: JSON.stringify(['ssh-host-1', '/srv/lab/app']),
    hostId: 'ssh-host-1',
    cwd: '/srv/lab/app',
    name: 'app',
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex · SSH',
    serviceLabels: ['Remote OpenAI'],
    targetCount: 2,
  })
  assert.equal(paired[1].cwd, '/srv/beta/repo')
  assert.equal(paired[1].name, 'repo')

  // Switching to paired SSH workspace selects exact target and preserves matching model when available.
  assert.equal(
    pickTargetForPairedSshWorkspace(targets, paired[0], { serviceId: 'remote-openai', modelId: 'o4-mini' }),
    ssh1b,
  )
  assert.equal(
    pickTargetForPairedSshWorkspace(targets, paired[0], { serviceId: 'other', modelId: 'unknown' }),
    ssh1a,
  )

  // Switching back to local restores remembered local target and never picks an SSH target.
  const preferredCodexKey = JSON.stringify([codex.model.hostId, codex.model.ref.providerId, codex.model.ref.modelId])
  assert.equal(pickTargetForLocalWorkspace(targets, preferredCodexKey), codex)
  assert.equal(pickTargetForLocalWorkspace([ssh1a, ssh2], preferredCodexKey), undefined)
})

test('same hostId containing both local and paired SSH targets isolates local dirs by exact target workspace descriptor', () => {
  const sharedHostId = 'shared-host'
  const localOnShared = target('codex', 'openai-local', model('openai-local', 'gpt-5', sharedHostId))
  const sshOnShared = {
    runtimeId: 'codex-ssh',
    runtimeLabel: 'Codex · SSH',
    serviceId: 'openai-ssh',
    serviceLabel: 'OpenAI SSH',
    workspace: { kind: 'ssh', cwd: '/srv/shared/remote' },
    model: model('openai-ssh', 'gpt-5', sharedHostId),
  }
  const mixedTargets = [localOnShared, sshOnShared]
  const sessions = [
    {
      ref: { providerId: 'openai-ssh', remoteSessionId: 'r-shared' },
      hostId: sharedHostId,
      runtimeId: 'codex-ssh',
      cwd: '/srv/shared/remote',
      model: sshOnShared.model.ref,
    },
    {
      ref: { providerId: 'openai-local', remoteSessionId: 'l-shared' },
      hostId: sharedHostId,
      runtimeId: 'codex',
      cwd: '/Users/alice/local-shared',
      model: localOnShared.model.ref,
    },
    {
      ref: { providerId: 'removed-svc', remoteSessionId: 'u-shared' },
      hostId: sharedHostId,
      cwd: '/srv/removed/unproven',
      model: { providerId: 'removed-svc', modelId: 'retired' },
    },
  ]

  assert.deepEqual(collectLocalWorkspaces(sessions, mixedTargets), ['/Users/alice/local-shared'])
  assert.equal(pickInitialLocalCwd(sessions, sessions[0].ref, mixedTargets), '/Users/alice/local-shared')
  assert.equal(pickInitialLocalCwd(sessions, sessions[2].ref, mixedTargets), '/Users/alice/local-shared')
})
