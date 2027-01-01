// @vitest-environment happy-dom
import { FerrobaseError } from '@ferrobase/client'
import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { Db } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { DEFAULT_DISPLAY } from '@tinycld/core/shared/internal/reports/format'
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { fakeReportsServer, refusedAnswer } from '../lib/fake-reports-server'
import { type ReportExportInput, useReportExport } from './use-report-export'

// The end of an export. Another user can be on the screen by then.

afterEach(() => {
    cleanup()
    useToastStore.setState(useToastStore.getInitialState(), true)
})

const INPUT: ReportExportInput = {
    source: { kind: 'saved', reportId: 'r1' },
    body: {
        reportId: 'r1',
        source: 'salesstub.orders',
        params: {},
        options: { today: '2026-11-07' },
    },
    display: DEFAULT_DISPLAY,
    state: 'ready',
    isUpdating: false,
    isEditing: false,
    isMainView: true,
    isFocused: true,
    title: 'Orders',
    defs: [],
    resolved: [],
}

/** Downloads one time from a server whose export route gives `answer`, and waits for the end. */
async function download(answer: () => Response | Promise<Response>) {
    const server = fakeReportsServer(request =>
        request.path.endsWith('/reports/export') ? answer() : { canSend: true }
    )
    const queryClient = new QueryClient()
    const db = { queryClient, fetch: server.fetch, context: {} } as unknown as Db
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(DbProvider, { db }, children)
    const { result } = renderHook(() => useReportExport(INPUT), { wrapper })
    act(() => result.current?.onDownload('csv'))
    const [mutation] = queryClient.getMutationCache().getAll()
    await waitFor(() => expect(mutation?.state.status).toBe('error'))
}

const toasts = () => useToastStore.getState().toasts.map(toast => toast.body)

describe('useReportExport after a failure', () => {
    it('shows the refusal of the server', async () => {
        const message = 'The report took too long to export.'
        await download(() => refusedAnswer(422, { error: { message } }))
        expect(toasts()).toEqual([message])
    })

    it('shows nothing when the user of the request signed out', async () => {
        await download(() => Promise.reject(new FerrobaseError('other_user', 'Signed out')))
        expect(toasts()).toEqual([])
    })
})
