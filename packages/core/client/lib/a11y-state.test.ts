import { expect, test } from 'vitest'
import { describedBy, groupA11y, invalidA11y } from './a11y-state'

test('an input with an error and a note names both texts', () => {
    expect(invalidA11y(true, describedBy('error', 'note'))).toEqual({
        'aria-invalid': true,
        'aria-describedby': 'error note',
    })
    expect(invalidA11y(true, describedBy('error', undefined))['aria-describedby']).toBe('error')
})

test('an input with a note and no error names the note', () => {
    expect(invalidA11y(false, 'note')).toEqual({ 'aria-describedby': 'note' })
    expect(groupA11y('Lines', false, 'note')).toMatchObject({ 'aria-describedby': 'note' })
    expect(groupA11y('Lines', false, 'note')).not.toHaveProperty('aria-invalid')
    expect(groupA11y('Lines', true, 'error')).toMatchObject({ 'aria-invalid': true })
})

test('with no text there is no empty id', () => {
    expect(describedBy(undefined, undefined)).toBeUndefined()
    expect(invalidA11y(false, undefined)).toEqual({})
})
