// What a screen does with one entry of the settings of the server, and with the operator groups of the user.
import type { OperatorGroupName, OperatorSetting } from '@ferrobase/client/operator'

/** `absent` has no row, `writable` has a control, and the two others show the value and a text. */
export type SettingState = 'absent' | 'writable' | 'deployment' | 'fixed'

export function settingStateOf(entry: OperatorSetting | undefined): SettingState {
    if (entry === undefined) return 'absent'
    if (entry.writable) return 'writable'
    // Each other lock has one neutral text: the app does not know more about how the server runs
    return entry.lock === 'deployment' ? 'deployment' : 'fixed'
}

export const DEPLOYMENT_TEXT = 'The configuration of the server sets this value. Change it there.'
export const FIXED_TEXT = 'This setting cannot be changed in the app.'
/** For an entry that is `pending`. */
export const PENDING_TEXT = 'Restart the server to use the new value.'

/** For an entry whose stored value the last start of the server left out. */
export const UNUSED_TEXT = 'The server did not use the stored value at its last start.'

/** A label inside a sentence. A name such as "S3" keeps its capital. */
export const inSentence = (label: string) =>
    label.replace(/^[A-Z](?=[a-z])/, first => first.toLowerCase())

export function lockTextOf(state: SettingState): string | null {
    if (state === 'deployment') return DEPLOYMENT_TEXT
    return state === 'fixed' ? FIXED_TEXT : null
}

/** A role holds a group as it is, or with each section of its family: `settings:*` holds `settings:upgrades`. */
export function holdsGroup(held: readonly string[], group: OperatorGroupName): boolean {
    const [family, section] = group.split(':')
    return held.includes(group) || (section !== undefined && held.includes(`${family}:*`))
}
