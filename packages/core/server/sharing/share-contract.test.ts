import {
    proveShareContract,
    type ShareChanges,
    type ShareUnderTest,
} from '@tinycld/core/server/sharing/share-contract'
import { expect, test } from 'vitest'

// `recipe.test.ts` runs the contract on a server. Here a small package in the memory breaks one rule at a time.

type Rule = 'outside' | 'openLink' | 'sameFile' | keyof ShareChanges

/** Shares of a package that keeps all rules but `broken`. An address is "<record> <file>". */
function shares(broken?: Rule, changes: Partial<ShareChanges> = {}) {
    let made = 0
    return async (): Promise<ShareUnderTest> => {
        made += 1
        const own = `record-${made}`
        let file = 1
        const gone = new Set<string>()
        const isRefused = () => [...gone].some(rule => rule !== broken)
        const go = (rule: keyof ShareChanges) => async () => void gone.add(rule)
        return {
            record: own,
            addressOf: async record => {
                if (isRefused() || (record !== own && broken !== 'outside')) return null
                return `${record} ${file}`
            },
            open: async address => {
                const isOld = address !== `${own} ${file}` && broken !== 'sameFile'
                if (broken === 'openLink') return new Response(null, { status: 500 })
                return new Response(null, { status: isRefused() || isOld ? 404 : 200 })
            },
            changes: {
                moveOut: go('moveOut'),
                trash: go('trash'),
                replaceFile: async () => {
                    file += 1
                },
                close: go('close'),
                end: go('end'),
                remove: go('remove'),
                suspendOwner: go('suspendOwner'),
                ...changes,
            },
        }
    }
}

test('a package that keeps all rules is right', async () => {
    await expect(proveShareContract(shares())).resolves.toBeUndefined()
})

test.each<[Rule, string]>([
    ['outside', 'a record outside the link: the package signed an address'],
    ['moveOut', 'a record that was moved out: the old address has the status 200'],
    ['trash', 'a record in the trash: the old address has the status 200'],
    ['sameFile', 'a replaced file: the old address has the status 200'],
    ['close', 'a closed link: the old address has the status 200'],
    ['end', 'an ended link: the old address has the status 200'],
    ['remove', 'a removed link: the old address has the status 200'],
    [
        'suspendOwner',
        'a link whose owner is disabled or a guest: the old address has the status 200',
    ],
    ['openLink', 'a new link: its own file has the status 500'],
])('says it when the rule "%s" is broken', async (rule, text) => {
    await expect(proveShareContract(shares(rule))).rejects.toThrow(text)
})

test('a server error after a change is no refusal', async () => {
    const makeShare = shares()
    const failing = async (): Promise<ShareUnderTest> => {
        const share = await makeShare()
        let isClosed = false
        const close = async () => {
            isClosed = true
        }
        const open = async (address: string) =>
            isClosed ? new Response(null, { status: 500 }) : share.open(address)
        return { ...share, open, changes: { ...share.changes, close } }
    }
    await expect(proveShareContract(failing)).rejects.toThrow('has the status 500')
})

test('no reason replaces the change of the owner', async () => {
    // As a caller with no types can pass it
    const excuse = 'Nobody is disabled here' as unknown as ShareChanges['suspendOwner']
    await expect(proveShareContract(shares(undefined, { suspendOwner: excuse }))).rejects.toThrow(
        'a link whose owner is disabled or a guest: a package cannot be without this change'
    )
})

test('a change that cannot happen needs its reason', async () => {
    const reason = 'A photo is in no folder'
    await expect(proveShareContract(shares(undefined, { moveOut: reason }))).resolves.toBe(
        undefined
    )
    await expect(proveShareContract(shares(undefined, { moveOut: ' ' }))).rejects.toThrow(
        'a record that was moved out: say why'
    )
})
