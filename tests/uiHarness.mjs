import { readFile } from 'node:fs/promises'
import { transformWithOxc } from 'vite'

let serial = 0
// Transform JSX in memory and replace all app services before evaluating it.
// No production client, browser, credentials, or emitted build files are involved.
export async function component(path, mocks = {}, exportName = 'default') {
  mocks = { ...mocks }
  const mockKey = `__guestImportUiMocks${++serial}`
  globalThis[mockKey] = mocks
  let source = await readFile(new URL(`../${path}`, import.meta.url), 'utf8')
  if (source.includes("from '../common/ConfirmationDialog'")) mocks['../common/ConfirmationDialog'] ||= await component('src/components/common/ConfirmationDialog.jsx')
  if (source.includes("from '../../utils/confirmationScope'")) mocks['../../utils/confirmationScope'] ||= await import('../src/utils/confirmationScope.js')
  if (source.includes("from '../../utils/taskTime'")) mocks['../../utils/taskTime'] ||= await import('../src/utils/taskTime.js')
  if (source.includes("from '../../utils/audio'")) mocks['../../utils/audio'] ||= { playWarning() {}, playCreate() {}, playChime() {} }
  if (source.includes("from '../../contexts/SettingsContext'")) mocks['../../contexts/SettingsContext'] ||= { useSettings: () => ({ audioChimes: true }) }
  source = source.replace(/import (.+?) from ['"](.+?)['"]/g, (_line, binding, specifier) => {
    if (Object.hasOwn(mocks, specifier)) return `const ${binding} = globalThis[${JSON.stringify(mockKey)}][${JSON.stringify(specifier)}]`
    if (specifier.startsWith('.')) throw new Error(`Unmocked app dependency: ${specifier}`)
    return `import ${binding} from ${JSON.stringify(import.meta.resolve(specifier))}`
  })
  const transformed = await transformWithOxc(source, path, { jsx: { runtime: 'automatic' } })
  const code = transformed.code.replaceAll('"react/jsx-runtime"', JSON.stringify(import.meta.resolve('react/jsx-runtime')))
  try { return (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`))[exportName] }
  finally { delete globalThis[mockKey] }
}
