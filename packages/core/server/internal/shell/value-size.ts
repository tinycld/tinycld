// An interim for the open part of G133: a `text` field has `maxBytes` in the schema, and a `json` field has none. With one,
// Ferrobase refuses the value itself, and this file goes away.
//
// All `before` hooks of a record share 100 ms of CPU time. `jsonBytes` measures the stored text of a value that no code
// read, with no parse. So do not read the value before this check, and do not read from the database before it.
import { jsonBytes, reject } from 'ferrobase:server'

/** Only an owner or an admin writes a setting. Each user but a guest can read all of them. */
export const SETTING_BYTES = 64 * 1024

export function refuseLargeValue(record: { value: unknown }, maxBytes: number): void {
    if (jsonBytes(record, 'value') <= maxBytes) return
    const message = `This value is too large to save. It can have at most ${maxBytes / 1024} KB.`
    throw reject('value_too_large', message, { field: 'value' })
}
