// @vitest-environment happy-dom
import { toggled } from '@tinycld/core/client/ui/form/MultiSelectInput'
import { expect, it } from 'vitest'

const options = [
    { value: 'a', label: 'A' },
    { value: 'b', label: 'B' },
]

it('keeps the order of the options', () => {
    expect(toggled(options, ['b'], 'a')).toEqual(['a', 'b'])
})

// The options can be a part of what a row has stored, such as after a choice that is no more offered
it('keeps the stored values that are no option', () => {
    expect(toggled(options, ['old', 'b'], 'a')).toEqual(['a', 'b', 'old'])
    expect(toggled(options, ['old', 'b'], 'b')).toEqual(['old'])
})
