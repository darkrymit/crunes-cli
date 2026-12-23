import { spawn } from 'node:child_process'

/** A program that has just started and does nothing. End it with `kill()`. */
export function sleeper() {
  return spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', windowsHide: true, detached: process.platform !== 'win32' })
}
