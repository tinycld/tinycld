import { removeRow } from '@tinycld/core/client/internal/lib/notify/remove-device'

/** The row of this phone on the server. A browser is no phone. */
export const useThisPhoneId = (): string | null => null

/** Removes a phone of the user. The native file also knows this phone. */
export const removePhone = removeRow

/** Removes this phone from a server that goes out of the list of the app, before the sign-out there. Never rejects. */
export const leaveServer = async (_url: string): Promise<void> => {}

/** Tells this phone which rows work on the server: the user can remove it in a browser. */
export const notePhoneRows = (_thisPhone: string | null, _ids: string[]): void => {}
