// @vitest-environment happy-dom
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { useForm } from '@tinycld/core/client/ui/form'
import {
    PUBLICATION_DEFAULTS,
    type PublicationValues,
} from '@tinycld/core/shared/internal/lib/web-forms/publication-schema'
import { createElement } from 'react'
import { afterEach, expect, it } from 'vitest'
import { PublishErrors } from './publish-late-errors.compiled'

// A server error comes after the submit, and the library writes it into the errors object that it gave before

afterEach(cleanup)

const server = (message: string) => ({ type: 'server', message })

it('shows a refusal of a save, also a second one', async () => {
    const { result } = renderHook(() =>
        useForm<PublicationValues>({ defaultValues: PUBLICATION_DEFAULTS })
    )
    const form = result.current
    const page = render(createElement(PublishErrors, { control: form.control }))
    await act(() => form.handleSubmit(() => {})())
    act(() => form.setError('root', server('Not now')))
    expect(page.container.textContent).toContain('Not now')
    act(() => form.setError('confirmation', server('Too rude')))
    expect(page.container.textContent).toContain('Not now')
    expect(page.container.textContent).toContain('Too rude')
})
