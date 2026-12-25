// The places of the uploads that are open at one time.
import { kv, type RouteContext } from 'ferrobase:server'
import {
    UPLOAD_PLACE_MS,
    UPLOADS_AT_ONCE,
    UPLOADS_AT_ONCE_OF_NETWORK,
} from '@tinycld/core/server/internal/forms/web/limits'

/** A free one of `count` places, as the key that frees it, or null. */
async function takeOne(prefix: string, count: number) {
    for (let place = 0; place < count; place++) {
        const key = `${prefix}:${place}`
        // It ends by itself for a call that could not free it
        if (await kv.set(key, 1, { ttl: UPLOAD_PLACE_MS, ifAbsent: true })) return key
    }
    return null
}

/**
 * The places of one upload of the form, as the function that frees them, or null when there is none: one of the form and,
 * with a known network, one of the network on the form, so that one network cannot hold all places of the form. The
 * network is only in the key of this limit, which goes away with the upload.
 */
export async function takePlaces(client: RouteContext<true>['client'], publication: string) {
    let ofNetwork: string | null = null
    if (client !== null) {
        const prefix = `forms.uploading-from:${publication}:${client.network}`
        ofNetwork = await takeOne(prefix, UPLOADS_AT_ONCE_OF_NETWORK)
        if (ofNetwork === null) return null
    }
    const ofForm = await takeOne(`forms.uploading:${publication}`, UPLOADS_AT_ONCE)
    const free = async () => {
        for (const key of [ofForm, ofNetwork]) if (key !== null) await kv.delete(key)
    }
    if (ofForm !== null) return free
    await free()
    return null
}
