// @vitest-environment happy-dom
import type { Connection } from '@ferrobase/client'
import { FerrobaseProvider } from '@ferrobase/client/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { useSearchResults } from '@tinycld/core/client/internal/lib/search/use-search-results'
import { type ComponentProps, createElement, type ReactNode } from 'react'
import { afterEach, expect, it } from 'vitest'

afterEach(cleanup)

const PACKAGES = [{ name: 'gizmos', label: 'Gizmos', icon: 'box', order: 1 }]

/** A session whose server answers a search only when the test says so. */
function sessionOf(userId: string) {
    const calls: ((value: unknown) => void)[] = []
    const connection = {
        call: () => new Promise(resolve => calls.push(resolve)),
    } as Partial<Connection>
    const value = { userId, connection } as ComponentProps<typeof FerrobaseProvider>['value']
    const answer = (id: string) => {
        const rows = [{ id, title: id, at: null }]
        for (const resolve of calls.splice(0)) resolve({ rows, more: false })
    }
    return { value, calls, answer }
}

function start(first: ReturnType<typeof sessionOf>) {
    const queryClient = new QueryClient()
    let session = first
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(
            QueryClientProvider,
            { client: queryClient },
            createElement(FerrobaseProvider, { value: session.value }, children)
        )
    const view = renderHook(({ text }) => useSearchResults(text, PACKAGES), {
        initialProps: { text: 'budget' },
        wrapper,
    })
    return {
        ids: () => view.result.current.result.rows.map(({ id }) => id),
        state: () => view.result.current,
        type: (text: string) => view.rerender({ text }),
        signIn: (next: ReturnType<typeof sessionOf>) => {
            session = next
            view.rerender({ text: 'budget' })
        },
    }
}

it('says of which text the rows are, while the rows of the next text do not come', async () => {
    const ada = sessionOf('ada')
    const search = start(ada)
    await waitFor(() => expect(ada.calls).toHaveLength(1))
    ada.answer('first')
    await waitFor(() => expect(search.ids()).toEqual(['first']))
    expect(search.state().searchId).toBe(search.state().typedId)

    search.type('budgets')
    expect(search.ids()).toEqual(['first'])
    expect(search.state()).toMatchObject({ isSearching: true })
    expect(search.state().searchId).not.toBe(search.state().typedId)

    await waitFor(() => expect(ada.calls).toHaveLength(1))
    ada.answer('second')
    await waitFor(() => expect(search.ids()).toEqual(['second']))
    expect(search.state().searchId).toBe(search.state().typedId)
})

it('gives no row of the last user to the next one, for the same text', async () => {
    const [ada, ben] = [sessionOf('ada'), sessionOf('ben')]
    const search = start(ada)
    await waitFor(() => expect(ada.calls).toHaveLength(1))
    ada.answer('of ada')
    await waitFor(() => expect(search.ids()).toEqual(['of ada']))

    search.signIn(ben)
    expect(search.ids()).toEqual([])
    await waitFor(() => expect(ben.calls).toHaveLength(1))
    ben.answer('of ben')
    await waitFor(() => expect(search.ids()).toEqual(['of ben']))
})
