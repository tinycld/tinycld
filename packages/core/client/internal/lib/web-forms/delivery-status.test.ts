import type { DeliveryRun } from '@tinycld/core/server/internal/forms/web/deliveries'
import { describe, expect, it } from 'vitest'
import { deliveriesOf } from './delivery-status'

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
