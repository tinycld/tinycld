// The stamp says when a visitor got the form. A program that posts without the read of the form has none, and one that
// posts at once is too fast.
import { tokens } from 'ferrobase:server'
import { readToken } from '@tinycld/core/server/internal/forms/web/token'
import { STAMP_LIFE_MS, STAMP_MIN_AGE_MS } from '@tinycld/core/shared/internal/lib/web-forms/proof'

const PURPOSE = 'forms.stamp'

interface Stamp {
    issued: number
}

export function makeStamp(publication: string): Promise<string> {
    const data: Stamp = { issued: Date.now() }
    return tokens.sign({ purpose: PURPOSE, subject: publication, data, ttl: STAMP_LIFE_MS })
}

export async function checkStamp(
    stamp: string,
    publication: string
): Promise<'ok' | 'too_fast' | 'invalid'> {
    const data = await readToken<Stamp>(stamp, PURPOSE, publication)
    if (data === null) return 'invalid'
    return Date.now() - data.issued < STAMP_MIN_AGE_MS ? 'too_fast' : 'ok'
}
