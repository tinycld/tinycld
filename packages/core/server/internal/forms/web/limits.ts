// The limits of one form, and before them those of one network on one form (`ctx.client.network`). Without the second,
// one visitor could use up the first and close the form for each other person. With no known network, only the first.
// Behind a proxy that is not in `--trusted-proxy`, all visitors have the network of the proxy, and then share the 5
// submissions. Many networks together, such as those of one IPv6 /48, can still use up the limits of a form.
import type { RateRule } from '@tinycld/core/server/rate-limit'
import { MB } from '@tinycld/core/shared/internal/lib/web-forms/file-limits'
import { MAX_FILES } from '@tinycld/core/shared/internal/lib/web-forms/submission'

export const HOUR_MS = 60 * 60 * 1000
export const NETWORK_SUBMIT_MS = 10 * 60 * 1000

/** A limit counts at most 1,000,000 in a window, so bytes count in units, each started one as a whole. */
const BYTE_UNIT = 4 * 1024
export const byteCost = (bytes: number) => Math.ceil(bytes / BYTE_UNIT)

// The stored submissions. A person sends a form a few times at most, and an office behind one address shares the count
export const NETWORK_SUBMITS: RateRule = {
    name: 'forms.submit-network',
    limit: 5,
    windowMs: NETWORK_SUBMIT_MS,
}
// Each submit that passes the stamp, also a refused one, but not a send again of a stored submission. Much higher, so
// that an honest visitor who gets refusals can still send
export const NETWORK_TRIES: RateRule = {
    name: 'forms.try-network',
    limit: 30,
    windowMs: NETWORK_SUBMIT_MS,
}
// The largest form two times: the most files of a submission, and the largest size that an admin can permit for one
export const NETWORK_UPLOADS: RateRule = {
    name: 'forms.upload-network',
    limit: 2 * MAX_FILES,
    windowMs: HOUR_MS,
}
export const NETWORK_UPLOAD_BYTES: RateRule = {
    name: 'forms.upload-bytes-network',
    limit: byteCost(2 * 100 * MB),
    windowMs: HOUR_MS,
}
// Each submit, before its body is read, so also one that no other limit counts: a wrong stamp, a filled trap, a send
// again. Far above the tries, so that a page whose answer was lost can send again
export const NETWORK_READS: RateRule = {
    name: 'forms.read-network',
    limit: 120,
    windowMs: NETWORK_SUBMIT_MS,
}

export const SUBMITS: RateRule = { name: 'forms.submit', limit: 200, windowMs: HOUR_MS }
// The tries of all networks together: without it, many networks could make the server check answers with no end
export const TRIES: RateRule = { name: 'forms.try', limit: 1000, windowMs: HOUR_MS }
export const UPLOADS: RateRule = { name: 'forms.upload', limit: 400, windowMs: HOUR_MS }
export const UPLOAD_BYTES: RateRule = {
    name: 'forms.upload-bytes',
    limit: byteCost(2048 * MB),
    windowMs: HOUR_MS,
}

// The uploads of one form at one time. The server runs at most 16 calls of stream routes at one time, for all forms and
// all other uploads, so one form must stay below that
export const UPLOADS_AT_ONCE = 12
// The uploads of one network at one time, on all forms together: the server does not limit them, and one network with
// the links of some forms could hold each place. The page of a form sends at most 2 files at one time, so this is for
// two persons, or two tabs
export const UPLOADS_AT_ONCE_OF_NETWORK = 4
// An upload holds its place as a short lease, which it takes again while its body arrives. The server cuts a body that is
// too slow from outside, so the route is not sure to run the code that frees the place: the lease then ends by itself
export const UPLOAD_LEASE_MS = 60_000
export const UPLOAD_LEASE_RENEW_MS = 20_000
export const BUSY_RETRY_SECONDS = 10
