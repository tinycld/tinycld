import { checkDecision } from '@tinycld/core/server/internal/terms/check'
import { expect, test } from 'vitest'

const declared = new Map([['shop', '2']])
const row = (name: string, version: string) => ({ package: name, terms_version: version })
const refusal = (code: string) => expect.objectContaining({ code })

test.each([
    ['a package that declares no terms', row('ghost', '1'), null, 'unknown_package'],
    ['a version that is not the present one', row('shop', '1'), null, 'not_current'],
    ['the accepted version', row('shop', '2'), '2', 'already_accepted'],
])('refuses %s', (_, decision, accepted, code) => {
    expect(() => checkDecision(decision, declared, accepted)).toThrow(refusal(code))
})

test.each([null, '1'])('takes the present version after %j', accepted => {
    expect(() => checkDecision(row('shop', '2'), declared, accepted)).not.toThrow()
})
