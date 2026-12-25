// An interim for G133 (`maxBytes` in the schema): Ferrobase then refuses the value before it parses the row for a hook, and
// this file goes away.
//
// All `before` hooks of a record share 100 ms of CPU time. The smallest limit with which the refusal of 256 KB of `{}` still
// comes, measured on the real server (M4 Pro, 2026-12-24): 10 ms with this function in the first hook. With the JSON text
// of the whole value it was 20 ms for a preference, and 140 ms for a setting, where the other hooks ran first. So the user
// got `hook_timeout` after many repeats, and no reason. What stays is the parse of the row, before our code runs.
//
// Call it before the hook waits for the database. A hook that ends at its limit in the answer of a database call leaves its
// runtime behind (G132), and some of these stop the server.
import { reject } from 'ferrobase:server'
import { isJsonLarger } from '@tinycld/core/shared/lib/json-size'

/** Only an owner or an admin writes a setting. Each user but a guest can read all of them. */
export const SETTING_BYTES = 64 * 1024

export function refuseLargeValue(value: unknown, maxBytes: number): void {
    if (!isJsonLarger(value, maxBytes)) return
    const message = `This value is too large to save. It can have at most ${maxBytes / 1024} KB.`
    throw reject('value_too_large', message, { field: 'value' })
}
