// @vitest-environment happy-dom
import type { SlotEntry } from 'ferrobase:packages'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ReportHostContribution } from '@tinycld/core/client/reports/lib/report-hosts'
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadReportHost, REPORT_HOST_LOAD_MS, useReportHosts } from './use-report-hosts'

const given = vi.hoisted(() => ({ entries: [] as unknown[] }))

vi.mock('ferrobase:packages', () => ({ slot: () => given.entries, packages: [] }))

afterEach(() => {
    cleanup()
    vi.useRealTimers()
    onlineManager.setOnline(true)
    given.entries = []
})

function entry(load: () => Promise<unknown>, name = 'zoo'): SlotEntry<ReportHostContribution> {
    return {
        slot: 'core.reportHost',
        package: name,
        order: 0,
        load: load as SlotEntry<ReportHostContribution>['load'],
    }
}

const giving = (value: unknown) => entry(async () => ({ default: value }))
const lost = () => Promise.reject(new Error('no file'))
const neverComes = () => new Promise<never>(() => {})
const comes = async (): Promise<unknown> => ({ default: {} })

function openHosts() {
    const client = new QueryClient()
    client.mount()
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children)
    return renderHook(useReportHosts, { wrapper })
}

describe('loadReportHost', () => {
    it('gives the default export of the entry', async () => {
        const query = () => ({ pen: 'north' })
        expect(await loadReportHost(giving({ query }))).toMatchObject({ query })
    })

    it.each([
        ['no object', 3],
        ['routes with no `newReport`', { routes: { report: () => '' } }],
        ['a `hosts` that is no function', { routes: { report: lost, newReport: lost, hosts: 1 } }],
        ['a query that is no function', { query: { pen: 'north' } }],
        ['an open target that is no function', { openTarget: 'zoo' }],
    ])('rejects %s', async (_, value) => {
        await expect(loadReportHost(giving(value))).rejects.toThrow()
    })

    it('rejects a file that never comes, at the limit', async () => {
        vi.useFakeTimers()
        const load = expect(loadReportHost(entry(neverComes))).rejects.toThrow('in time')
        await vi.advanceTimersByTimeAsync(REPORT_HOST_LOAD_MS)
        await load
    })
})

describe('useReportHosts', () => {
    const stateOf = (result: { current: ReturnType<typeof useReportHosts> }, key: string) =>
        result.current.sourceHost(key).status

    it('fails only the package whose file does not come', async () => {
        given.entries = [entry(lost), entry(comes, 'farm')]
        const { result } = openHosts()
        await waitFor(() => expect(stateOf(result, 'zoo.animals')).toBe('failed'))
        expect(stateOf(result, 'farm.cows')).toBe('ready')
    })

    it('loads a lost file again on Try again', async () => {
        given.entries = [entry(vi.fn(comes).mockImplementationOnce(lost))]
        const { result } = openHosts()
        await waitFor(() => expect(stateOf(result, 'zoo.animals')).toBe('failed'))
        act(() => result.current.retry('zoo.animals'))
        await waitFor(() => expect(stateOf(result, 'zoo.animals')).toBe('ready'))
    })

    it('loads a lost file again when the network comes back', async () => {
        given.entries = [entry(vi.fn(comes).mockImplementationOnce(lost))]
        const { result } = openHosts()
        await waitFor(() => expect(stateOf(result, 'zoo.animals')).toBe('failed'))
        act(() => {
            onlineManager.setOnline(false)
            onlineManager.setOnline(true)
        })
        await waitFor(() => expect(stateOf(result, 'zoo.animals')).toBe('ready'))
    })
})
