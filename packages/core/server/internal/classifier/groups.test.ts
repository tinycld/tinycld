import type { ClassificationEvidence } from '@tinycld/core/server/classifier'
import {
    checkEvidence,
    groupsOf,
    type Member,
} from '@tinycld/core/server/internal/classifier/groups'
import { expect, test } from 'vitest'

function member(id: string, given: { when?: string; needsFull?: boolean; auto?: boolean } = {}) {
    const { when = 'It is', needsFull = false, auto = false } = given
    const labels = ['Reply', 'Junk'].map(name => ({
        id: `${name} of ${id}`,
        label: `label of ${id}`,
        name,
        assignWhen: `${when} ${name}`,
        autoAction: auto,
    }))
    return { request: `of ${id}`, user: { id, role: 'member' }, labels, needsFull } as Member
}
const evidence = (users: string[], subject = 'A', body?: string): ClassificationEvidence => ({
    users,
    metadata: { subject },
    body,
})
const usersIn = (groups: { members: Member[] }[]) =>
    groups.map(({ members }) => members.map(({ user }) => user.id))

test('users with the same request are in one group, also from two groups of the package', () => {
    const members = ['a', 'b', 'c'].map(id => member(id))
    const given = [evidence(['a', 'b']), evidence(['c'])]
    expect(usersIn(groupsOf(members, given, 'metadata').groups)).toEqual([['a', 'b', 'c']])
})

test('another text, label or need of the full text makes another group', () => {
    const members = [
        member('a'),
        member('b', { when: 'Only' }),
        member('c'),
        member('d', { needsFull: true }),
        member('e', { needsFull: true, auto: true }),
        // With no need of the full text, the automatic action changes no request
        member('f', { auto: true }),
    ]
    const given = [evidence(['a', 'b', 'd', 'e', 'f']), evidence(['c'], 'B')]
    const { groups } = groupsOf(members, given, 'metadata')
    expect(usersIn(groups)).toEqual([['a', 'f'], ['b'], ['d'], ['e'], ['c']])
})

test('another body makes another group only in the stage that sends it', () => {
    const members = [member('a'), member('b'), member('c')]
    const given = [evidence(['a'], 'A', 'one'), evidence(['b'], 'A', 'two'), evidence(['c'])]
    expect(usersIn(groupsOf(members, given, 'metadata').groups)).toEqual([['a', 'b', 'c']])
    const full = groupsOf(members, given, 'full')
    expect(usersIn(full.groups)).toEqual([['a'], ['b']])
    expect(full.withoutBody).toEqual([members[2]])
})

test('labels that are too large leave only their user out', () => {
    const members = [member('a'), member('b', { when: 'w'.repeat(20_000) })]
    const { groups, tooLarge } = groupsOf(members, [evidence(['a', 'b'])], 'metadata')
    expect(usersIn(groups)).toEqual([['a']])
    expect(tooLarge).toEqual([members[1]])
})

test('evidence for a user who was not asked for, or in two groups, is refused', () => {
    const members = [member('a'), member('b')]
    expect(checkEvidence([evidence(['a'])], members)).toHaveLength(1)
    for (const wrong of [
        [evidence(['c'])],
        [evidence(['a']), evidence(['a', 'b'], 'B')],
        [evidence(['a', 'a'])],
        null,
        [{ users: ['a'], metadata: { subject: 5 } }],
    ]) {
        expect(() => checkEvidence(wrong, members)).toThrow()
    }
})
