// One owner per mounted chat. A user action waits for the current poll and
// prevents another poll from overtaking it, including while the Host is slow.
export class SessionActions {
  private poll?: Promise<void>
  pending = false

  refresh(read: () => Promise<void>) {
    if (this.pending || this.poll) return
    this.poll = Promise.resolve().then(read).finally(() => {
      this.poll = undefined
    })
    return this.poll
  }

  async run(action: () => Promise<void>) {
    if (this.pending) return
    this.pending = true
    try {
      await this.poll
      await action()
    } finally {
      this.pending = false
    }
  }
}
