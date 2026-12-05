import type { CordisXPlatform, CordisXPlatformResult, CordisXSessionProjection } from 'cordisx/contracts'
import type { Ref } from './session.js'

type BackgroundTasks = CordisXPlatform['tasks'] & {
  readIfAuthorized?: (input: { session: Ref }) => Promise<CordisXPlatformResult<CordisXSessionProjection>>
}

/** Older Hosts do not support a non-interactive read; never replace it with a prompting poll. */
export async function readInBackground(platform: CordisXPlatform, session: Ref) {
  const tasks = platform.tasks as BackgroundTasks
  if (typeof tasks.readIfAuthorized !== 'function') return { status: 'unsupported' as const }
  const result = await tasks.readIfAuthorized({ session })
  if (!result.ok) {
    return result.error.code === 'permission-denied' || result.error.code === 'permission-undeclared'
      ? { status: 'unauthorized' as const }
      : { status: 'error' as const, code: result.error.code }
  }
  return { status: 'read' as const, chat: result.value }
}
