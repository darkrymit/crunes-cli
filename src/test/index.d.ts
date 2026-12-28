export { installCrunesTestHooks, setCrunesTestRoots } from './register.js'

export interface CrunesTestPermissions {
  allow?: string[]
  deny?: string[]
}

export interface CrunesTestOptions {
  cwd?: string
  projectRoot?: string
  pluginDir?: string | null
  permissions?: CrunesTestPermissions | null
  vars?: Record<string, unknown>
  requestedSections?: string[] | null
  pluginId?: string | null
  projectName?: string
  allowStdin?: boolean
  mocks?: Record<string, Record<string, unknown>>
  /** Mocked `@lib/<name>` modules keyed by library short name. */
  libraries?: Record<string, Record<string, unknown>>
}

export interface CrunesTestEnv {
  utils: Record<string, any>
  cleanup(): Promise<void>
}

export function setupCrunesTest(options?: CrunesTestOptions): CrunesTestEnv
