import { execFile } from 'node:child_process'

const POWERSHELL_SCRIPT =
  'Get-Process | ForEach-Object { $at = try { ([DateTimeOffset]$_.StartTime).ToUnixTimeMilliseconds() } catch { "" }; "$at $($_.Id)" }'

function ask(command, args) {
  return new Promise(resolve => {
    const child = execFile(command, args, { encoding: 'utf8', windowsHide: true, timeout: 15_000, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout) => resolve(err ? '' : stdout))
    child.stdin?.end()
  })
}

/** `[[days-]hours:]minutes:seconds`, as ps prints how long a process has run. */
export function elapsedMs(text) {
  const [, days = 0, hours = 0, minutes, seconds] = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(text)
  return (((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000
}

/** `20261223212433.091000+120`: local time, and by how many minutes it is ahead of UTC. */
export function wmicTime(text) {
  const [year, month, day, hour, minute, second] = [text.slice(0, 4), ...text.slice(4, 14).match(/\d\d/g)].map(Number)
  return Date.UTC(year, month - 1, day, hour, minute, second, Number(text.slice(15, 18))) - Number(text.slice(21)) * 60_000
}

/** Lines of a start and a process number. The start is missing when its owner does not let us know. */
function readStarts(text, toMs) {
  const starts = new Map()
  for (const line of text.split('\n')) {
    const [, start, pid] = /^\s*(?:(\S+)\s+)?(\d+)\s*$/.exec(line) ?? []
    if (pid) starts.set(Number(pid), start ? toMs(start) : null)
  }
  return starts.size ? starts : null
}

/**
 * When every process on this computer started: a Map from its number to milliseconds, or to null
 * when that is not known. Null instead of a Map when nobody can say.
 */
export async function processStarts() {
  if (process.platform === 'win32') {
    // Newer versions of Windows come without wmic. PowerShell is always there, but takes seconds.
    return readStarts(await ask('wmic', ['process', 'get', 'CreationDate,ProcessId']), wmicTime)
      ?? readStarts(await ask('powershell', ['-NoProfile', '-NonInteractive', '-Command', POWERSHELL_SCRIPT]), Number)
  }
  const now = Date.now()
  return readStarts(await ask('ps', ['-A', '-o', 'etime=', '-o', 'pid=']), elapsed => now - elapsedMs(elapsed))
}
