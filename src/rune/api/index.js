import * as md from './md.js'
import * as treeUtils from './tree.js'
import { createFsUtils } from './fs.js'
import { createShellUtils, killProcessTree } from './shell.js'
import { createJsonUtils } from './json.js'
import { createYamlUtils } from './yaml.js'
import { createXmlUtils } from './xml.js'
import { createCsvUtils } from './csv.js'
import { createHttpUtils } from './http.js'
import { createEnvUtils } from './env.js'
import { createVarsUtils } from './vars.js'
import { createOsInfo } from './os.js'
import { createArchiveUtils } from './archive.js'
import { createCacheUtils } from './cache.js'
import { createSqliteUtils } from './sqlite.js'
import { createWsUtils } from './ws.js'
import { createDbUtils } from './db.js'
import { createNotifyUtils } from './notify.js'
import { createStdinUtils } from './stdin.js'
import { isGlobMatch } from '../../shared/match.js'
import { checkedSection } from '../../shared/section.js'

export function createSectionUtils(patterns) {
  return {
    create(name, data, { title, attrs } = {}) {
      return checkedSection({ name, title, attrs: attrs ?? {}, data })
    },
    match(sectionName, overridePatterns) {
      const p = overridePatterns !== undefined ? overridePatterns : patterns;
      if (p == null) return true
      return isGlobMatch(sectionName, p)
    },
    selected() {
      return patterns
    }
  }
}

export function createUtils(dir, checkPermission = null, pluginDir = null, permissions = { allow: [], deny: [] }, vars = {}, requestedSections = null, pluginId = null, projectName = undefined, { allowStdin = true, stdin = undefined, env = undefined, call = undefined } = {}) {
  const fs     = createFsUtils(dir, checkPermission, pluginDir, pluginId)
  const sqlite = createSqliteUtils(dir, checkPermission, { pluginId, projectName })
  // Commands and runes this one waits for; a rune stopped by its time limit takes them with it.
  const children = new Set()
  const trackStop = stop => {
    children.add(stop)
    return () => children.delete(stop)
  }
  const trackChild = child => child.on('close', trackStop(() => killProcessTree(child, 'SIGKILL')))
  /** What to close once the rune has ended, beside what the namespaces below keep themselves. */
  const closers = []
  let _ws
  let _db
  let _archive
  let _yaml
  let _xml
  let _csv

  const utils  = {
    md,
    tree: treeUtils,
    section: createSectionUtils(requestedSections),
    fs,
    shell:   createShellUtils(dir, checkPermission, { trackChild, baseEnv: env, call }),
    json:    createJsonUtils(dir, fs),
    get yaml() {
      return _yaml ??= createYamlUtils(dir, fs)
    },
    get xml() {
      return _xml ??= createXmlUtils(dir, fs)
    },
    get csv() {
      return _csv ??= createCsvUtils(dir, fs)
    },
    http:    createHttpUtils(checkPermission),
    env:     createEnvUtils(dir, checkPermission, permissions),
    vars:    createVarsUtils(vars),
    os:      createOsInfo(),
    get archive() {
      return _archive ??= createArchiveUtils(dir, checkPermission)
    },
    cache:   createCacheUtils(dir, checkPermission, { pluginId, projectName }),
    sqlite,
    get ws() {
      return _ws ??= createWsUtils(checkPermission)
    },
    get db() {
      return _db ??= createDbUtils(dir, checkPermission)
    },
    notify:  createNotifyUtils(checkPermission),
    stdin:   createStdinUtils({ allowStdin, stream: stdin }),
    trackChild,
    trackStop,
    onDispose: close => closers.push(close),
  }
  return {
    utils,
    dispose: async ({ killChildren = false } = {}) => {
      const stopped = killChildren ? [...children].map(stop => stop()) : []
      sqlite.dispose()
      if (_ws) _ws.dispose()
      utils.http.disposeServers()
      utils.http.disposeRequests()
      if (_db) await _db.dispose()
      for (const close of closers) await close()
      utils.shell.dispose()
      await Promise.all(stopped)
    }
  }
}
