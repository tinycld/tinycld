// Two reports that no server test can ship: one of core, and one whose source is of another package.
import { describe, expect, test } from 'vitest'
import { guestPackageOf } from './guest-package'

const shipped = (key: string, source: string) => ({
    key,
    title: 'Orders',
    revision: 1,
    spec: { source },
})
const stored = (key: string, source: string) => ({
    shipped_key: key,
    title: 'Orders',
    description: '',
    source,
    spec: { source },
})
const packageOf = (key: string, source: string) =>
    guestPackageOf(stored(key, source), [shipped(key, source)])

describe('guestPackageOf', () => {
    test('is the package of a report that has its source there', () => {
        expect(packageOf('zoo.costs', 'zoo.feedings')).toBe('zoo')
    })

    test('is null for a report that the package does not publish', () => {
        const report = { ...shipped('zoo.costs', 'zoo.feedings'), unpublished: true }
        expect(guestPackageOf(stored('zoo.costs', 'zoo.feedings'), [report])).toBeNull()
    })

    test('is null for a report of core', () => {
        expect(packageOf('core.costs', 'core.entries')).toBeNull()
    })

    test('is null for a report whose source is of another package', () => {
        expect(packageOf('zoo.costs', 'farm.feedings')).toBeNull()
    })
})
