import type { ChildProcess } from 'node:child_process'

import { registerLocalAiCleanup } from '@main/core/application/ownedLocalAiShutdown'
import { terminateProcessTree, waitForProcessExit } from '@main/utils/processRunner'

const stopping = new WeakMap<ChildProcess, Promise<void>>()

/** Only ever terminate an exact child created by Denar, never an engine by name or port. */
export function stopOwnedLocalChild(child: ChildProcess, label: string): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  let pending = stopping.get(child)
  if (!pending) {
    pending = (async () => {
      await terminateProcessTree(child, true, label, 4000)
      if (!(await waitForProcessExit(child, 1500))) throw new Error(`${label} did not exit.`)
    })().finally(() => stopping.delete(child))
    stopping.set(child, pending)
  }
  return pending
}

export function registerOwnedLocalChild(child: ChildProcess, label: string): () => void {
  return registerLocalAiCleanup(() => stopOwnedLocalChild(child, label))
}
