import { Platform } from 'react-native'
import { afterBlur } from './hold-native-focus'

// On Android the content of a layer that goes away stays until the blur of its field is sent (see `afterBlur`). After a
// change of the user or the server it must not: it is the content of the user before. A closed keyboard is worth less, and
// in the background Android stops the timers, so it would stay until the app comes back.
//
// `lib/data-context` calls `dropKeptContent`, so nothing here can import the data.

let user = 0
const kept = new Set<() => void>()

/** A number for the present user. Content notes it when it renders. */
export const contentUser = (): number => user

/**
 * Whether content that rendered for `itsUser` stays until its blur. A layer above `DataProvider` that stays open over a
 * change of the user, and does not render again, keeps the old number and closes with no wait: only a keyboard can then
 * stay open.
 */
export const staysUntilBlur = (itsUser: number): boolean =>
    Platform.OS === 'android' && itsUser === user

/** `afterBlur`, or earlier when the user changes. */
export function keepUntilBlur(remove: () => void): () => void {
    const end = () => {
        cancel()
        remove()
    }
    const cancelBlur = afterBlur(end)
    const cancel = () => {
        cancelBlur()
        kept.delete(end)
    }
    kept.add(end)
    return cancel
}

/** The user or the server changes: removes the kept content now, and keeps none of the layers that go with this user. */
export function dropKeptContent(): void {
    user++
    for (const end of [...kept]) end()
}
