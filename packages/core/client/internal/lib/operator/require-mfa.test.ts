// No test server holds `requireMfa` above itself, so only this test has the state `fixed` of the requirement.
import { FerrobaseError } from '@ferrobase/client'
import { readRequireMfa } from '@tinycld/core/client/internal/lib/operator/require-mfa'
import { expect, test } from 'vitest'

function operatorThat(refusal?: string) {
    const writes: unknown[] = []
    return {
        writes,
        mfa: async () => ({ requireMfa: true }),
        setRequireMfa: async (on: boolean, options?: { dryRun?: boolean }) => {
            writes.push([on, options])
            if (refusal !== undefined) throw new FerrobaseError(refusal, 'text of the server')
            return { requireMfa: on, dryRun: options?.dryRun === true }
        },
    }
}

test('a dry run of the present value says that the value can be changed', async () => {
    const operator = operatorThat()
    expect(await readRequireMfa(operator)).toEqual({ requireMfa: true, state: 'writable' })
    expect(operator.writes).toEqual([[true, { dryRun: true }]])
})

test('a value that is held above the server is fixed', async () => {
    const state = await readRequireMfa(operatorThat('shard_level_key'))
    expect(state).toEqual({ requireMfa: true, state: 'fixed' })
})

test('another refusal of the dry run fails the read', async () => {
    await expect(readRequireMfa(operatorThat('server_busy'))).rejects.toThrow('text of the server')
})
