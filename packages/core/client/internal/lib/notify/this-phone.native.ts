import { device } from '@tinycld/core/client/internal/lib/notify/device'

// The texts are in `this-phone.ts`

export const useThisPhoneId = (): string | null => device.useThisPhone(phone => phone.id)

export const removePhone = device.removeDevice

export const leaveServer = device.leaveServer

export const notePhoneRows = device.noteRows
