import { useSyncExternalStore } from 'react'
import { guestNameCarry, guestImportPrompt } from '../../utils/appData'
import ConfirmationDialog from '../common/ConfirmationDialog'

export default function GuestNameDialog() {
  const offer = useSyncExternalStore(guestNameCarry.subscribe, guestNameCarry.getSnapshot, guestNameCarry.getSnapshot)
  const importing = useSyncExternalStore(guestImportPrompt.subscribe, guestImportPrompt.getSnapshot, guestImportPrompt.getSnapshot)
  // Do not change or interrupt the existing task/note import prompt.
  if (!offer || importing) return null
  return <ConfirmationDialog title="Use my guest name for this account?" description={`Use “${offer.name}” for ${offer.destination}? Your guest name will stay on this device. Cancel keeps the account's current greeting name.`} confirmLabel="Use guest name" onConfirm={() => guestNameCarry.accept(offer)} onCancel={() => guestNameCarry.dismiss(offer)} />
}
