import { REQUEST_TIMEOUT_MS } from '@ferrobase/client/auth'
import { useQuery } from '@tanstack/react-query'
import { withTimeLimit } from '@tinycld/core/client/internal/lib/time-limit'
import {
    formFetch,
    formRefusalOf,
    publicFormRoute,
} from '@tinycld/core/client/internal/lib/web-forms/form-fetch'
import { ServerUnreachableError } from '@tinycld/core/client/lib/server-fetch'
import { definitionSchema } from '@tinycld/core/shared/lib/forms/definition'
import { z } from 'zod'

const publicFormSchema = z.object({
    name: z.string(),
    confirmation: z.string(),
    slug: z.string(),
    definition: definitionSchema,
    requirePow: z.boolean(),
    maxUploadMb: z.number(),
    stamp: z.string(),
    minDelayMs: z.number(),
})

export type PublicForm = z.infer<typeof publicFormSchema>

/** The link names no form that a visitor can use. A token that the server cannot read is one too. */
export class FormGoneError extends Error {}

/** For a small request, whose `fetch` has no limit. */
export const publicRequestLimit = () => ({
    ms: 2 * REQUEST_TIMEOUT_MS,
    signal: new AbortController().signal,
    errorAtLimit: () => new ServerUnreachableError('The server gave no answer in time'),
})

export const publicFormKey = (token: string) => ['public-form', token]

export async function fetchPublicForm(token: string) {
    return withTimeLimit(publicRequestLimit(), async signal => {
        const response = await formFetch(publicFormRoute(token), { signal })
        if (response.status === 404 || response.status === 400) throw new FormGoneError()
        if (!response.ok) throw await formRefusalOf(response)
        return { form: publicFormSchema.parse(await response.json()), receivedAt: Date.now() }
    })
}

export function usePublicForm(token: string) {
    const q = useQuery({
        queryKey: publicFormKey(token),
        queryFn: () => fetchPublicForm(token),
        retry: (count, err) => !(err instanceof FormGoneError) && count < 2,
        staleTime: Number.POSITIVE_INFINITY,
    })
    // A form that is on the screen stays there: a read of a new stamp that fails must not take what the visitor typed
    if (q.data) {
        return { status: 'ready' as const, form: q.data.form, receivedAt: q.data.receivedAt }
    }
    if (q.isPending) return { status: 'loading' as const }
    if (q.error instanceof FormGoneError) return { status: 'gone' as const }
    return { status: 'error' as const }
}
