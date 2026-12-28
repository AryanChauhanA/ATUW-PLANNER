import { createContext, useContext, useEffect } from 'react'
import { useOwnedData } from '../hooks/useOwnedData'
import { toSettings } from '../utils/dataModel'
import { dataEngine, navigationLifecycle } from '../utils/appData'
import DataStatus from '../components/settings/DataStatus'
import GuestImportDialog from '../components/settings/GuestImportDialog'
import { greetingName } from '../utils/greetingName'
import GuestNameDialog from '../components/settings/GuestNameDialog'

const SettingsContext = createContext()

export function SettingsProvider({ children }) {
  const settings = useOwnedData('settings')
  const values = toSettings(settings.items)
  const setters = Object.fromEntries(Object.keys(values).map(field => [
    'set' + field[0].toUpperCase() + field.slice(1),
    value => {
      const current = toSettings(dataEngine.read('settings', settings.ownerId))[field]
      return settings.change({ id: field, value: typeof value === 'function' ? value(current) : value })
    },
  ]))
  useEffect(() => {
    const root = document.documentElement
    root.classList.remove('theme-cyan', 'theme-magenta', 'theme-emerald', 'theme-amber')
    if (values.accentColor !== 'cyan') root.classList.add('theme-' + values.accentColor)
  }, [values.accentColor])

  // Account changes remount editors/dialogs so their drafts cannot be submitted as another owner.
  return <SettingsContext.Provider key={settings.ownerId === undefined ? 'loading' : settings.ownerId === null ? 'guest' : `user:${settings.ownerId}`} value={{ ...values, ...setters, greetingName: greetingName(settings.ownerId, values, dataEngine.getAccountName()), nameReady: settings.ownerId === null || (!!settings.ownerId && dataEngine.status(settings.ownerId).initialized) }}>
    {settings.ready ? children : <div className="p-4 text-muted">{navigationLifecycle?.getError() ? <><p role="alert">{navigationLifecycle.getError()}</p><button onClick={() => window.location.reload()} className="mt-3 rounded-xl border border-border px-4 py-2">Reload this tab</button></> : 'Loading account...'}</div>}
    <DataStatus />
    <GuestImportDialog />
    <GuestNameDialog />
  </SettingsContext.Provider>
}

// The context and hook intentionally share this module.
// eslint-disable-next-line react-refresh/only-export-components
export const useSettings = () => useContext(SettingsContext)
