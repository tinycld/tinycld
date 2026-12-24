// @vitest-environment happy-dom
import { render } from '@testing-library/react'
import { expect, test } from 'vitest'
import { h } from '../../../../../../tests/element'
// With no platform in the name, as `PublicFormScreen` does
import { TrapField } from './TrapField'

// `tests/e2e/web-forms-send.spec.ts` has the field of the web
test('the public page of a form has no trap field on native', () => {
    const { container } = render(h(TrapField, { onChangeText: () => {} }))
    expect(container.innerHTML).toBe('')
})
