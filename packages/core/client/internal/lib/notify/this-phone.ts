import { removeRow } from '@tinycld/core/client/internal/lib/notify/remove-device'

/** The row of this phone on the server. A browser is no phone. */
export const useThisPhoneId = (): string | null => null

/** Removes a phone of the user. The native file also knows this phone. */
export const removePhone = removeRow
