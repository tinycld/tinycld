import { removeRow } from '@tinycld/core/client/internal/lib/notify/remove-device'

/** The row of this phone on the server. A browser is no phone. */
export const useThisPhoneId = (): string | null => null

/** Removes a phone of the user. The native file also knows this phone. */
export const removePhone = removeRow

/** Tells this phone which rows work on the server: the user can remove it in a browser. */
export const notePhoneRows = (_thisPhone: string | null, _ids: string[]): void => {}
