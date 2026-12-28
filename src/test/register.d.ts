export interface CrunesTestRoots {
  projectRoot?: string | null
  pluginRoot?: string | null
}

export function setCrunesTestRoots(roots?: CrunesTestRoots): void
export function installCrunesTestHooks(roots?: CrunesTestRoots): void
