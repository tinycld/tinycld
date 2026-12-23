// @vitest-environment happy-dom
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { createQueryClient } from '@tinycld/core/client/internal/lib/query-client'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { SignInError } from '@tinycld/core/client/lib/auth'
import { createElement, type ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { z } from 'zod'

const PASSWORD = 'TestUser1234!'
const schema = z.object({ name: z.string().min(1, 'Enter a name'), password: z.string() })

function renderForm(save: (values: z.infer<typeof schema>) => Promise<unknown>) {
    const client = createQueryClient()
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children)
    const defaultValues = { name: 'user', password: PASSWORD }
    const { result } = renderHook(
        () => useAuthForm({ schema, defaultValues, operation: 'test', save }),
        { wrapper }
    )
    return { client, form: result }
}

afterEach(cleanup)

test.each([
    ['succeeds', async () => 'done'],
    ['fails', () => Promise.reject(new SignInError('invalid_credentials', { text: 'Refused' }))],
])('the password is not kept after a save that %s, while the form is on the screen', async (_, save) => {
    const { client, form } = renderForm(save)
    const kept = () =>
        JSON.stringify(
            client
                .getMutationCache()
                .getAll()
                .map(({ state }) => state)
        )
    act(() => form.current.submit())
    await waitFor(() => expect(kept()).toContain(PASSWORD))
    await waitFor(() => expect(kept()).not.toContain(PASSWORD), { timeout: 1_500 })
})

test('a refusal is on the form, and the form can go again', async () => {
    const save = vi.fn(async (_: z.infer<typeof schema>): Promise<unknown> => {
        throw new SignInError('invalid_credentials', { text: 'Refused' })
    })
    const { form } = renderForm(save)
    act(() => form.current.submit())
    await waitFor(() => expect(form.current.error).toBe('Refused'))
    expect(form.current.isBusy).toBe(false)

    save.mockResolvedValue('done')
    act(() => form.current.submit())
    await waitFor(() => expect(form.current.isBusy).toBe(true))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(form.current.error).toBeNull()

    // The next screen comes after a success, so a second Enter sends nothing
    act(() => form.current.submit())
    expect(save).toHaveBeenCalledTimes(2)
})

test('a value that the schema refuses is not sent', async () => {
    const save = vi.fn(async () => 'done')
    const { form } = renderForm(save)
    act(() => form.current.setValue('name', ''))
    act(() => form.current.submit())
    await waitFor(() => expect(form.current.control.getFieldState('name').error).toBeTruthy())
    expect(save).not.toHaveBeenCalled()
})
