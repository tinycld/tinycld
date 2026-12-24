import { deliveryGroups, groupsOf } from '@tinycld/core/server/internal/notify/groups'
import { describe, expect, test } from 'vitest'

const usersOf = (count: number) => Array.from({ length: count }, (_, index) => `user-${index}`)
const sizes = (groups: string[][]) => groups.map(group => group.length)

test('groups have each entry one time, in order', () => {
    expect([...groupsOf([1, 2, 3, 4, 5], 2)]).toEqual([[1, 2], [3, 4], [5]])
    expect([...groupsOf([], 2)]).toEqual([])
})

describe('the first run', () => {
    test('one job delivers to at most 40 users', () => {
        expect(sizes(deliveryGroups(usersOf(1), 1))).toEqual([1])
        expect(sizes(deliveryGroups(usersOf(40), 1))).toEqual([40])
        expect(sizes(deliveryGroups(usersOf(41), 1))).toEqual([40, 1])
    })

    test('each of 1,001 users is in one group', () => {
        const users = usersOf(1001)
        const groups = deliveryGroups(users, 1)
        expect(sizes(groups)).toEqual([...Array(25).fill(40), 1])
        expect(groups.flat()).toEqual(users)
    })
})

describe('a later run', () => {
    test('one user stays one group', () => {
        for (const attempt of [2, 3, 5]) {
            expect(deliveryGroups(['user'], attempt)).toEqual([['user']])
        }
    })

    test('a job that could not make its groups makes no group of more than 40', () => {
        expect(sizes(deliveryGroups(usersOf(1001), 2))).toEqual([...Array(25).fill(40), 1])
    })

    // A busy server makes a group fail too, and a job for each user would give it much more work
    test('a group that fails makes two jobs, until the user who makes it fail is alone', () => {
        const [bad, ...others] = usersOf(40)
        const delivered: string[] = []
        const steps: number[] = []
        let failing = [bad, ...others]
        while (failing.length > 1) {
            const halves = deliveryGroups(failing, 2)
            expect(halves).toHaveLength(2)
            expect(halves.flat()).toEqual(failing)
            const [withBad, good] = halves
            delivered.push(...good)
            steps.push(delivered.length)
            failing = withBad
        }
        expect(failing).toEqual([bad])
        expect(steps).toEqual([20, 30, 35, 37, 38, 39])
        expect(delivered.sort()).toEqual(others.sort())
    })
})
