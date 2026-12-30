// The places of the uploads that are open at one time.
import { kv, type RouteContext } from 'ferrobase:server'
import {
    UPLOAD_LEASE_MS,
    UPLOAD_LEASE_RENEW_MS,
    UPLOADS_AT_ONCE,
    UPLOADS_AT_ONCE_OF_NETWORK,
} from '@tinycld/core/server/internal/forms/web/limits'

/** A free one of `count` places, as the key that frees it, or null. */
async function takeOne(prefix: string, count: number) {
    for (let place = 0; place < count; place++) {
        const key = `${prefix}:${place}`
        if (await kv.set(key, 1, { ttl: UPLOAD_LEASE_MS, ifAbsent: true })) return key
    }
    return null
}

/**
 * The places of one upload of the form, or null when there is none: one of the form and, with a known network, one of
 * the network on the form, so that one network cannot hold all places of the form. The network is only in the key of this
 * limit, which goes away with the upload. `free` gives them back at the end of the upload.
 */
export async function takePlaces(client: RouteContext<true>['client'], publication: string) {
    let ofNetwork: string | null = null
    if (client !== null) {
        const prefix = `forms.uploading-from:${publication}:${client.network}`
        ofNetwork = await takeOne(prefix, UPLOADS_AT_ONCE_OF_NETWORK)
        if (ofNetwork === null) return null
    }
    const ofForm = await takeOne(`forms.uploading:${publication}`, UPLOADS_AT_ONCE)
    let isFree = false
    const free = async () => {
        isFree = true
        for (const key of [ofForm, ofNetwork]) if (key !== null) await kv.delete(key)
    }
    let taken = Date.now()
    /** For each part of the body that arrives. A part can be read after `free`, and then takes no place again. */
    const keep = async () => {
        if (Date.now() - taken < UPLOAD_LEASE_RENEW_MS) return
        taken = Date.now()
        for (const key of [ofForm, ofNetwork]) {
            if (isFree) return
            if (key !== null) await kv.set(key, 1, { ttl: UPLOAD_LEASE_MS })
        }
    }
    if (ofForm !== null) return { free, keep }
    await free()
    return null
}
