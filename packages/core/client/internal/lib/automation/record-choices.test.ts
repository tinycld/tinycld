import {
    CORE_PICKERS,
    checkedPickers,
    choicesOf,
    detailOf,
} from '@tinycld/core/client/internal/lib/automation/record-choices'
import type { RecordPicker } from '@tinycld/core/client/lib/automation/record-pickers'
import { expect, test } from 'vitest'

// A picker says something of a record that the person cannot read, so it must not be asked before that is known
test('asks for the second line only when the record above is known', () => {
    const picker: RecordPicker = {
        orderBy: 'name',
        name: ({ name }) => String(name),
        within: 'parent',
        detail: (_, parent) => (parent ? `In ${String(parent.name)}` : 'No parent to read'),
    }
    const child = { id: 'c', name: 'Child', parent: 'p' }
    const parents = new Map([['p', { id: 'p', name: 'Top' }]])
    const loading = { byId: new Map(), isReady: false, isError: false }
    const ready = { ...loading, isReady: true }
    const held = { ...loading, byId: parents }
    // A query that failed never gets ready, and the picker would say that the person cannot read the record above
    const failed = { ...loading, isError: true }
    expect(detailOf(picker, child, loading)).toBe('')
    expect(detailOf(picker, child, ready)).toBe('No parent to read')
    expect(detailOf(picker, child, held)).toBe('In Top')
    expect(detailOf(picker, child, failed)).toBe('Details did not load')
    expect(detailOf(picker, { id: 't', name: 'T', parent: '' }, failed)).toBe('No parent to read')
    expect(detailOf({ ...picker, detail: undefined }, child, failed)).toBe('')
})

const labels = [
    { id: 'l2', name: 'urgent work' },
    { id: 'l1', name: 'Älter' },
    { id: 'l3', name: 'Work' },
]
const schemas = {
    gadgets: {
        collections: {
            shelves: { compiled: { search: { fields: ['name'] } } },
            boxes: { compiled: {} },
        },
    },
}
const picker: RecordPicker = { orderBy: 'name', name: ({ name }) => String(name) }
const namesOf = (term: string, given = picker) =>
    choicesOf(given, labels, term).map(({ name }) => name)

test('the choices are in the order of the names, and have each word of the search', () => {
    expect(namesOf('')).toEqual(['Älter', 'urgent work', 'Work'])
    expect(namesOf(' WORK  urg ')).toEqual(['urgent work'])
    expect(namesOf('none')).toEqual([])
})

test('a picker can leave records out of the list', () => {
    expect(namesOf('', { ...picker, offers: ({ id }) => id !== 'l1' })).toEqual([
        'urgent work',
        'Work',
    ])
})

test('a person with no name shows the address, and one who is deleted is no choice', () => {
    const users = [
        { id: 'u1', name: '', email: 'ada@example.test', deleted: false },
        { id: 'u2', name: 'Bo', email: 'bo@example.test', deleted: true },
    ]
    const ofUsers = CORE_PICKERS.users as RecordPicker
    expect(choicesOf(ofUsers, users, '')).toMatchObject([{ id: 'u1', name: 'ada@example.test' }])
})

test('a package gives pickers of its own collections only', () => {
    const given = { 'gadgets/shelves': picker }
    expect(checkedPickers('gadgets', given, schemas)).toEqual(given)
    for (const wrong of [
        { 'widgets/shelves': picker },
        { users: picker },
        { 'gadgets/shelves': { name: picker.name } },
        { 'gadgets/shelves': { orderBy: 'name' } },
        { 'gadgets/shelves': { ...picker, offers: true } },
        { 'gadgets/shelves': { ...picker, useReasons: {} } },
        null,
    ]) {
        expect(() => checkedPickers('gadgets', wrong, schemas)).toThrow()
    }
})

test('a search names a field of the search index of the collection of the picker', () => {
    const given = { 'gadgets/shelves': { ...picker, search: 'name' } }
    expect(checkedPickers('gadgets', given, schemas)).toEqual(given)
    for (const [address, search] of [
        ['gadgets/shelves', 'colour'],
        ['gadgets/boxes', 'name'],
        ['gadgets/nothing', 'name'],
    ]) {
        const wrong = { [String(address)]: { ...picker, search } }
        expect(() => checkedPickers('gadgets', wrong, schemas)).toThrow('search index')
    }
})
