import type { DeliveryRun } from '@tinycld/core/shared/internal/lib/web-forms/delivery-run'
import { describe, expect, it } from 'vitest'
import { deliveriesOf, versionOf, waitBefore } from './delivery-status'

const run = (rule: string, state: DeliveryRun['state']): DeliveryRun => ({
    submission: 's',
    rule,
    firedAt: 1,
    state,
})

describe('deliveriesOf', () => {
    it('has nothing for a submission with no run', () => {
        expect(deliveriesOf([]).get('s')).toBeUndefined()
    })

    it('does not count a destination whose conditions did not match', () => {
        expect(deliveriesOf([run('a', 'unmatched')]).get('s')).toBeUndefined()
    })

    it('counts each destination', () => {
        const runs = [run('a', 'delivered'), run('b', 'running')]

        expect(deliveriesOf(runs).get('s')).toEqual({ delivered: 1, failed: 0, total: 2 })
    })

    it('counts a skipped action as not delivered, and as a failure', () => {
        const runs = [run('a', 'delivered'), run('b', 'skipped')]

        expect(deliveriesOf(runs).get('s')).toEqual({ delivered: 1, failed: 1, total: 2 })
    })
})

describe('versionOf', () => {
    const of = (rule: string, count: number) => ({ rule, count, fired: 5, finished: null })

    it('does not change for a run of a destination of another form', () => {
        const before = versionOf([of('a', 1)], ['a'])

        expect(versionOf([of('a', 1), of('b', 3)], ['a'])).toBe(before)
    })

    it('changes for a new run of a destination of the form', () => {
        expect(versionOf([of('a', 2)], ['a'])).not.toBe(versionOf([of('a', 1)], ['a']))
    })

    it('does not depend on the order of the rows', () => {
        const rows = [of('a', 1), of('b', 2)]

        expect(versionOf(rows, ['a', 'b'])).toBe(versionOf([...rows].reverse(), ['b', 'a']))
    })
})

describe('waitBefore', () => {
    it('lets a first call go at once, and holds the next one for the rest of a second', () => {
        expect(waitBefore(0, 50_000)).toBe(0)
        expect(waitBefore(50_000, 50_400)).toBe(600)
        expect(waitBefore(50_000, 52_000)).toBe(0)
    })
})
