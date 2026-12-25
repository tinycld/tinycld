// @vitest-environment happy-dom
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { useForm } from '@tinycld/core/client/ui/form'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { OrderForm } from './form-renderer-errors.compiled'

// A server error comes after the submit, and the library writes it into the errors object that it gave before

afterEach(cleanup)

const server = (message: string) => ({ type: 'server', message })

async function submitted(layout: 'sections' | 'wizard') {
    const { result } = renderHook(() => useForm<FormValues>({ defaultValues: { name: 'A' } }))
    const form = result.current
    const page = render(createElement(OrderForm, { form, layout }))
    await act(() => form.handleSubmit(() => {})())
    const summary = () => page.queryByTestId('form-error-summary')?.textContent ?? ''
    return { form, page, summary }
}

describe.each(['sections', 'wizard'] as const)('a late server error, layout %s', layout => {
    it('shows in the summary, also a second one', async () => {
        const { form, summary } = await submitted(layout)
        expect(summary()).toBe('')
        act(() => form.setError('root', server('Not now')))
        expect(summary()).toContain('Not now')
        act(() => form.setError('name', server('Taken')))
        expect(summary()).toContain('Not now')
        expect(summary()).toContain('Taken')
    })

    it('shows at its field', async () => {
        const { form, page } = await submitted(layout)
        act(() => form.setError('name', server('Taken')))
        expect(page.queryByTestId('form-field-name-error')?.textContent ?? '').toBe('Taken')
    })
})
