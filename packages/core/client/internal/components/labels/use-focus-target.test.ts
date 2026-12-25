// @vitest-environment happy-dom

import { cleanup, renderHook } from '@testing-library/react'
import { useFocusTarget } from '@tinycld/core/client/internal/components/labels/use-focus-target'
import type { ViewInstance } from 'react-native'
import { afterEach, expect, test } from 'vitest'

// The orders of a row that comes in late. The list makes them too fast for a browser test.

afterEach(() => {
    cleanup()
    document.body.replaceChildren()
})

/** On web, the instance of a view is its element. */
function newButton() {
    const element = document.createElement('button')
    document.body.append(element)
    return { element, instance: element as unknown as ViewInstance }
}

const targetOf = () => renderHook(useFocusTarget).result.current

test('a button that is out of the page gets the focus when it comes in, one time', () => {
    const target = targetOf()
    expect(target.focus()).toBe(false)
    const { element, instance } = newButton()
    target.ref(instance)
    expect(document.activeElement).toBe(element)

    element.blur()
    target.ref(null)
    target.ref(instance)
    expect(document.activeElement).toBe(document.body)
})

test('a late button takes the focus from the control that had it at the start, and from no other', () => {
    const [first, late, other] = [newButton(), newButton(), newButton()]
    const target = targetOf()
    first.element.focus()
    target.focus()
    target.ref(late.instance)
    expect(document.activeElement).toBe(late.element)

    target.ref(null)
    target.focus()
    other.element.focus()
    target.ref(late.instance)
    expect(document.activeElement).toBe(other.element)
})

test('after the next dialog opens, a late button does not take the focus', () => {
    const target = targetOf()
    target.focus()
    target.forget()
    target.ref(newButton().instance)
    expect(document.activeElement).toBe(document.body)
})
