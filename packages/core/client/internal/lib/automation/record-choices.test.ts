import {
    choicesOf,
    hasRecordPicker,
} from '@tinycld/core/client/internal/lib/automation/record-choices'
import { expect, test } from 'vitest'

const labels = [
    { id: 'l2', name: 'urgent work', scope: 'shared' },
    { id: 'l1', name: 'Älter', scope: 'personal' },
    { id: 'l3', name: 'Work', scope: 'shared' },
]
const namesOf = (term: string, match = {}) =>
    choicesOf('core/labels', labels, { term, match }).map(({ name }) => name)

test('only a collection that core can name has a picker', () => {
    const targets = ['core/labels', 'users', 'gadgets/shelves', 'toString', undefined]
    expect(targets.map(hasRecordPicker)).toEqual([true, true, false, false, false])
})

test('the choices are in the order of the names, and have each word of the search', () => {
    expect(namesOf('')).toEqual(['Älter', 'urgent work', 'Work'])
    expect(namesOf(' WORK  urg ')).toEqual(['urgent work'])
    expect(namesOf('none')).toEqual([])
})

test('a param can ask for records with given values', () => {
    expect(namesOf('', { scope: 'personal' })).toEqual(['Älter'])
})

test('a person with no name shows the address, and one who is deleted is no choice', () => {
    const users = [
        { id: 'u1', name: '', email: 'ada@example.test', deleted: false },
        { id: 'u2', name: 'Bo', email: 'bo@example.test', deleted: true },
    ]
    expect(choicesOf('users', users, {})).toEqual([{ id: 'u1', name: 'ada@example.test' }])
})
