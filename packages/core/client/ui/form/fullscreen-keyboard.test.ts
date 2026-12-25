// @vitest-environment happy-dom
//
// On a phone on its side, the keyboard of Android covers the whole app with its own editor, also the label, Cancel and
// Save. Each input of the kit must refuse it.
import { cleanup, render } from '@testing-library/react'
import {
    type Control,
    NumberInput,
    TextAreaInput,
    TextInput,
    useForm,
} from '@tinycld/core/client/ui/form'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import type { ReactElement } from 'react'
import type { TextInputProps } from 'react-native'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'

// React Native Web drops the prop
const inputs = vi.hoisted(() => ({ disableFullscreenUI: [] as unknown[] }))
vi.mock('react-native', async importOriginal => ({
    ...(await importOriginal<object>()),
    TextInput: ({ disableFullscreenUI }: TextInputProps) => {
        inputs.disableFullscreenUI.push(disableFullscreenUI)
        return null
    },
}))

beforeEach(() => {
    inputs.disableFullscreenUI = []
})
afterEach(cleanup)

const INPUTS: Record<string, (control: Control) => ReactElement> = {
    TextInput: control => h(TextInput, { control, name: 'cog' }),
    TextAreaInput: control => h(TextAreaInput, { control, name: 'cog' }),
    NumberInput: control => h(NumberInput, { control, name: 'cog' }),
    PlainInput: () => h(PlainInput),
}

test.each(
    Object.entries(INPUTS)
)('%s refuses the full-screen editor of the keyboard', (_name, input) => {
    const Form = () => input(useForm().control)
    render(h(Form))
    expect(new Set(inputs.disableFullscreenUI)).toEqual(new Set([true]))
})
