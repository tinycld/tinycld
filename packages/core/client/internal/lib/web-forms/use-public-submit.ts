import { newId } from '@ferrobase/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { FormHost } from '@tinycld/core/client/internal/lib/forms/form-host'
import { withTimeLimit } from '@tinycld/core/client/internal/lib/time-limit'
import { MAX_PARALLEL_UPLOADS } from '@tinycld/core/client/internal/lib/upload-source'
import {
    FormRefusal,
    formFetch,
    formRefusalOf,
    publicFormRoute,
} from '@tinycld/core/client/internal/lib/web-forms/form-fetch'
import { postToParent } from '@tinycld/core/client/internal/lib/web-forms/parent-messages'
import { usePendingFiles } from '@tinycld/core/client/internal/lib/web-forms/pending-files-store'
import { solveChallenge } from '@tinycld/core/client/internal/lib/web-forms/pow-solver'
import { sendFile } from '@tinycld/core/client/internal/lib/web-forms/send-file'
import {
    fetchPublicForm,
    type PublicForm,
    publicFormKey,
    publicRequestLimit,
} from '@tinycld/core/client/internal/lib/web-forms/use-public-form'
import { errorToString } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { mapHostErrors } from '@tinycld/core/client/ui/forms/form-error-handler'
import {
    isStale,
    POW_MAX_AGE_MS,
    STAMP_MAX_AGE_MS,
    TICKET_MAX_AGE_MS,
} from '@tinycld/core/shared/internal/lib/web-forms/freshness'
import type { PowChallenge, PowProof } from '@tinycld/core/shared/internal/lib/web-forms/proof'
import { createWorkQueue } from '@tinycld/core/shared/internal/lib/work-queue'
import type { FormValues } from '@tinycld/core/shared/lib/forms/logic'
import { useRef, useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'

// Past the server's minimum fill time, so clock skew never trips it.
const MARGIN_MS = 250
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, Math.max(0, ms)))

/** A phone on a slow line must not split it between many files: the server ends a file that is too slow. */
const AT_ONCE = Math.min(2, MAX_PARALLEL_UPLOADS)

// Started when the page loads, so the hashing runs while the visitor types.
function usePowSolution(token: string, enabled: boolean) {
    const query = useQuery({
        queryKey: ['public-form-pow', token],
        enabled,
        staleTime: Number.POSITIVE_INFINITY,
        queryFn: () =>
            withTimeLimit(publicRequestLimit(), async signal => {
                const route = publicFormRoute(token, '/challenge')
                const response = await formFetch(route, { signal })
                if (!response.ok) throw await formRefusalOf(response)
                const challenge: PowChallenge = await response.json()
                return { proof: await solveChallenge(challenge), solvedAt: Date.now() }
            }),
    })
    // The server takes a proof for one submit, so after a Send that failed the page takes a new one
    const isSpent = useRef(false)
    return {
        spend: () => {
            isSpent.current = true
        },
        /** A proof that the server still takes, or undefined when the form asks for none. */
        fresh: async (): Promise<PowProof | undefined> => {
            if (!enabled) return undefined
            const held = query.data
            const isUsable = held && !isStale(held.solvedAt, Date.now(), POW_MAX_AGE_MS)
            if (isUsable && !isSpent.current) return held.proof
            // At the load of the page this joins the request that runs already
            const next = await query.refetch({ cancelRefetch: false })
            if (next.error) throw next.error
            isSpent.current = false
            return next.data?.proof
        },
    }
}

function idsOf(raw: unknown): string[] {
    if (Array.isArray(raw)) return raw.map(String)
    return raw ? [String(raw)] : []
}

/** The values of the file fields, which hold local ids, and all other values. */
function splitValues(form: PublicForm, values: FormValues) {
    const isFile = new Set(
        form.definition.fields.filter(f => f.kind === 'file').map(f => f.key as string)
    )
    const entries = Object.entries(values)
    const picked = entries
        .filter(([key]) => isFile.has(key))
        .map(([key, value]) => ({ key, ids: idsOf(value) }))
        .filter(({ ids }) => ids.length > 0)
    return { picked, answers: Object.fromEntries(entries.filter(([key]) => !isFile.has(key))) }
}

interface Ticket {
    ticket: string
    at: number
}

interface Upload {
    field: string
    id: string
}

/**
 * The uploads of one page. A ticket is kept by the local id of its file, so that a second Send sends only the files that
 * did not arrive.
 */
function useUploads(token: string, clientId: string) {
    const tickets = useRef(new Map<string, Ticket>())
    const [percent, setPercent] = useState<number | null>(null)
    const ticketOf = (id: string) => {
        const held = tickets.current.get(id)
        if (!held || isStale(held.at, Date.now(), TICKET_MAX_AGE_MS)) return null
        return held.ticket
    }
    const send = async (
        uploads: Upload[],
        headersOfUpload: () => Promise<Record<string, string>>
    ) => {
        const files = usePendingFiles.getState().files
        const missing = uploads.filter(u => ticketOf(u.id) === null && files[u.id])
        const total = missing.reduce((sum, u) => sum + files[u.id].size, 0)
        const sent = new Map<string, number>()
        const report = () => {
            const done = [...sent.values()].reduce((sum, bytes) => sum + bytes, 0)
            if (total > 0) setPercent(Math.floor((done / total) * 100))
        }
        const inTurn = createWorkQueue(AT_ONCE)
        const signal = new AbortController().signal
        const one = async ({ field, id }: Upload) => {
            const route = publicFormRoute(token, `/files/${encodeURIComponent(field)}`)
            const headers = { ...(await headersOfUpload()), 'x-form-client': clientId }
            const { ticket } = await sendFile(route, files[id].file, headers, {
                onProgress: bytes => {
                    sent.set(id, bytes)
                    report()
                },
            })
            tickets.current.set(id, { ticket, at: Date.now() })
        }
        // All of them end before a failure shows, so that the ticket of each file that arrived is kept
        const results = await Promise.allSettled(missing.map(u => inTurn(signal, () => one(u))))
        setPercent(null)
        const failed = results.find(result => result.status === 'rejected')
        if (failed) throw failed.reason
    }
    return { send, ticketOf, percent, forget: () => tickets.current.clear() }
}

// Field errors land on their fields; anything else (a stale stamp, a failed
// proof of work, a rate limit, no network) is the form's root error, which
// the wizard's error summary shows.
function showFailure(
    host: FormHost,
    form: PublicForm,
    rhf: UseFormReturn<FormValues>,
    error: unknown
) {
    const refused = error instanceof FormRefusal ? error : null
    const known = new Set(form.definition.fields.map(f => f.key as string))
    const found = Object.entries(mapHostErrors(host, refused?.errors ?? {}).fields)
    const ofFields = found.filter(([key]) => known.has(key))
    for (const [key, message] of ofFields) rhf.setError(key, { type: 'server', message })
    if (ofFields.length > 0) return
    const message = refused ? refused.message : errorToString(error)
    rhf.setError('root', { type: 'server', message })
}

export function usePublicSubmit(o: {
    token: string
    form: PublicForm
    receivedAt: number
    host: FormHost
    rhf: UseFormReturn<FormValues>
    /** The values of the form without those that stay on the device. */
    outgoing: (values: FormValues) => FormValues
}) {
    const queryClient = useQueryClient()
    // One id for the submission of this page: after a lost answer, the server then knows that it has it already
    const clientId = useRef(newId()).current
    const honeypot = useRef('')
    const pow = usePowSolution(o.token, o.form.requirePow)
    const uploads = useUploads(o.token, clientId)

    // A tab left open past the stamp's life gets a new one, not an error.
    const freshStamp = async () => {
        if (!isStale(o.receivedAt, Date.now(), STAMP_MAX_AGE_MS)) {
            return { stamp: o.form.stamp, receivedAt: o.receivedAt }
        }
        const next = await queryClient.fetchQuery({
            queryKey: publicFormKey(o.token),
            queryFn: () => fetchPublicForm(o.token),
            staleTime: 0,
        })
        return { stamp: next.form.stamp, receivedAt: next.receivedAt }
    }

    const post = async (body: object) =>
        withTimeLimit(publicRequestLimit(), async signal => {
            const response = await formFetch(publicFormRoute(o.token, '/submit'), {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
                signal,
            })
            if (!response.ok) throw await formRefusalOf(response)
        })

    const send = async (values: FormValues) => {
        const { stamp, receivedAt } = await freshStamp()
        // The server takes no upload and no submit that comes too soon after the read of the form
        await wait(receivedAt + o.form.minDelayMs + MARGIN_MS - Date.now())
        const { picked, answers } = splitValues(o.form, o.outgoing(values))
        const all = picked.flatMap(({ key, ids }) => ids.map(id => ({ field: key, id })))
        await uploads.send(all, async () => {
            const proof = await pow.fresh()
            const stamped = { 'x-form-stamp': stamp }
            return proof ? { ...stamped, 'x-form-proof': JSON.stringify(proof) } : stamped
        })
        const files = Object.fromEntries(
            picked.map(({ key, ids }) => [
                key,
                ids.map(uploads.ticketOf).filter(ticket => ticket !== null),
            ])
        )
        // Again: the uploads can take longer than the life of a proof
        const proof = await pow.fresh()
        await post({ answers, files, clientId, stamp, website: honeypot.current, proof })
    }

    const onError = (error: unknown) => {
        // The server can have used up the proof, also when its answer was lost
        pow.spend()
        if (error instanceof FormRefusal && error.code === 'invalid_stamp') {
            void queryClient.refetchQueries({ queryKey: publicFormKey(o.token) })
        }
        showFailure(o.host, o.form, o.rhf, error)
    }

    const mutation = useMutation({
        mutationFn: send,
        onSuccess: () => {
            usePendingFiles.getState().clear()
            uploads.forget()
            postToParent({ type: 'tinycld:form-submitted', form: o.form.slug })
        },
        onError,
    })
    return {
        // Returned so the wizard keeps Send off until the send settles; the
        // error is already handled by onError.
        submit: () => mutation.mutateAsync(o.rhf.getValues()).catch(() => undefined),
        isSubmitting: mutation.isPending,
        isDone: mutation.isSuccess,
        percent: uploads.percent,
        honeypot: {
            onChangeText: (v: string) => {
                honeypot.current = v
            },
        },
    }
}
