import { newId } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { and, eq, isNull, not } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { isGone, saved } from '@tinycld/core/client/internal/lib/refusals'
import { useGroupGrants } from '@tinycld/core/client/lib/groups/use-group-grants'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { usePersons } from '@tinycld/core/client/lib/use-persons'
import schema from '@tinycld/core/schema'
import { useState } from 'react'
import { SHARE_ROLES, type ShareRole } from '../lib/access'
import { showReportError } from '../lib/report-errors'
import { useReportRecord } from './useReportRecord'

const CANDIDATE_LIMIT = 20

const onError = showReportError('reports.share', 'Could not change sharing')

/** The people whose name has the typed text. A guest can get a share, so no role is left out. */
function useShareCandidates(search: string, exclude: ReadonlySet<string>) {
    const term = search.trim().toLowerCase()
    const { persons, isError, retry } = usePersons()
    const found =
        term === ''
            ? []
            : persons
                  .filter(({ id, name }) => !exclude.has(id) && name.toLowerCase().includes(term))
                  .sort((a, b) => a.name.localeCompare(b.name))
                  .slice(0, CANDIDATE_LIMIT)
    return { candidates: found, hasFailed: isError && term !== '', retry }
}

// The share dialog's data: the shares with a person, the grants to groups, the people search and the publish switch.
// Each change is written at once.
export function useReportShares(reportId: string) {
    const record = useReportRecord(reportId)
    const core = usePackage('core')
    const shares = core.collection(schema.report_shares)
    const reports = core.collection(schema.reports)
    const { data } = useLiveQuery({
        queryKey: ['reports.shares.direct', reportId],
        query: q =>
            q
                .from({ share: shares })
                .where(({ share }) => and(eq(share.report, reportId), not(isNull(share.user)))),
    })
    const groups = useGroupGrants({
        collection: shares,
        roles: SHARE_ROLES,
        queryKey: [reportId],
        isForResource: grant => eq(grant.report, reportId),
        buildRow: grant => ({ ...grant, report: reportId }),
    })
    // The search box's text and the role that a pick adds: local UI state
    const [search, setSearch] = useState('')
    const [role, setRole] = useState<ShareRole>('viewer')
    const direct = (data ?? []).flatMap(share =>
        share.user ? [{ id: share.id, user: share.user, role: share.role ?? 'viewer' }] : []
    )
    const owner = record.record?.owner ?? ''
    const people = useShareCandidates(search, new Set([owner, ...direct.map(row => row.user)]))
    const add = useMutation({
        mutationFn: function* (userId: string) {
            yield shares.insert({
                id: newId(),
                report: reportId,
                user: userId,
                group_id: null,
                role,
            })
        },
        onSuccess: () => setSearch(''),
        onError,
    })
    const changeRole = useMutation({
        mutationFn: function* ({ shareId, next }: { shareId: string; next: ShareRole }) {
            yield shares.update(shareId, draft => {
                draft.role = next
            })
        },
        onError,
    })
    const remove = useMutation({
        mutationFn: (shareId: string) => saved(shares.delete(shareId), isGone),
        onError,
    })
    const publish = useMutation({
        mutationFn: function* (published: boolean) {
            yield reports.update(reportId, draft => {
                draft.published = published
            })
        },
        onError: showReportError('reports.publish', 'Could not change who sees the report'),
    })
    return {
        state: record.state,
        retry: record.retry,
        title: record.record?.title ?? '',
        owner,
        published: record.record?.published === true,
        access: record.access,
        direct,
        groups,
        people,
        search,
        setSearch,
        role,
        setRole,
        add: (userId: string) => add.mutate(userId),
        changeRole: (shareId: string, next: ShareRole) => changeRole.mutate({ shareId, next }),
        remove: (shareId: string) => remove.mutate(shareId),
        setPublished: (published: boolean) => publish.mutate(published),
    }
}

export type ReportShares = ReturnType<typeof useReportShares>
