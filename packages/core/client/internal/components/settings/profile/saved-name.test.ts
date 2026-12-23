import {
    nameCameIn,
    type SavedName,
    savedNameOf,
    saveEnded,
} from '@tinycld/core/client/internal/components/settings/profile/saved-name'
import { expect, test } from 'vitest'

type Step = ['row' | 'saved', string]

/** The name after each step: a row that comes in, or the end of a save of this screen. */
function namesAfter(first: string, steps: Step[]): string[] {
    let state: SavedName = savedNameOf(first)
    return steps.map(([kind, name]) => {
        state = kind === 'row' ? nameCameIn(state, name) : saveEnded(state, name)
        return state.name
    })
}

test('a name of another page is the saved one', () => {
    expect(namesAfter('Old', [['row', 'Other']])).toEqual(['Other'])
})

test('the row of a save can come before its answer, or after it', () => {
    expect(
        namesAfter('Old', [
            ['row', 'A'],
            ['saved', 'A'],
        ])
    ).toEqual(['A', 'A'])
    expect(
        namesAfter('Old', [
            ['saved', 'A'],
            ['row', 'A'],
        ])
    ).toEqual(['A', 'A'])
})

test('the late row of an earlier save does not bring its name back', () => {
    const steps: Step[] = [
        ['saved', 'A'],
        ['saved', 'B'],
        ['row', 'A'],
        ['row', 'B'],
    ]
    expect(namesAfter('Old', steps)).toEqual(['A', 'B', 'B', 'B'])
})

test('a late answer does not go over the newer name of another page', () => {
    const steps: Step[] = [
        ['row', 'A'],
        ['row', 'Other'],
        ['saved', 'A'],
    ]
    expect(namesAfter('Old', steps)).toEqual(['A', 'Other', 'Other'])
})

test('after its row came in, an earlier name can come back from another page', () => {
    const steps: Step[] = [
        ['saved', 'A'],
        ['row', 'A'],
        ['row', 'Old'],
    ]
    expect(namesAfter('Old', steps)).toEqual(['A', 'A', 'Old'])
})

test('a save back to an earlier name counts', () => {
    const steps: Step[] = [
        ['row', 'A'],
        ['saved', 'A'],
        ['saved', 'Old'],
        ['row', 'Old'],
        ['saved', 'A'],
        ['row', 'A'],
    ]
    expect(namesAfter('Old', steps)).toEqual(['A', 'A', 'Old', 'Old', 'A', 'A'])
})
