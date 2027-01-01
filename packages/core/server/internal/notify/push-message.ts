import type { PushSendOptions, Rec } from 'ferrobase:server'
import { fitText } from '@tinycld/core/server/internal/notify/fit-text'
import { safePath } from '@tinycld/core/shared/internal/lib/notify/safe-path'

type PushedRow = Pick<Rec<'core/notifications'>, 'id' | 'user' | 'title' | 'body' | 'path'>

const TITLE = { characters: 200, bytes: 256 }
const MAX_BODY_BYTES = 2048
/** A push service takes 4096 bytes of JSON. The rest is for the names that Ferrobase and the service add. */
const MAX_MESSAGE_BYTES = 3500

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

/** The body in the room that the message has left. JSON writes a quote or a line break with two bytes. */
function fitBody(body: string, room: number) {
    for (let bytes = MAX_BODY_BYTES; bytes >= 64; bytes /= 2) {
        const text = fitText(body, { characters: 1000, bytes })
        if (bytesOf(text) <= room) return text
    }
    return ''
}

/**
 * The push of a notification, to all devices of its user, or only to `devices`. The user can change the row before it,
 * so each value is checked again.
 */
export function pushMessage(
    { id, user, title, body, path }: PushedRow,
    devices: string[] | null = null
): PushSendOptions {
    const page = safePath(path ?? null)
    const message = {
        ...(devices === null ? { users: [user] } : { devices }),
        // The push service refuses a control character in a title
        title: fitText(title, TITLE).replace(/[\n\t]/g, ' '),
        // A second send for the same notification replaces the first one on the phone, also when that one shows. No
        // `collapseKey` beside it: a service keeps only four keys of those for a phone that is off, and then drops pushes
        tag: id,
        // Without it, an iPhone is silent
        sound: 'default',
        // The name `notification` is refused: a push service has its own field with this name
        data: { notification_id: id, user, ...(page !== null && { path: page }) },
    }
    const text = body ? fitBody(body, MAX_MESSAGE_BYTES - bytesOf(message)) : ''
    return text === '' ? message : { ...message, body: text }
}
