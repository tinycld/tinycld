import { newId } from '@ferrobase/client'
import { useFerrobaseCollection, usePackage } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { and, eq, isNull, not } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { isGone, saved, showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useGroupGrants } from '@tinycld/core/client/lib/groups/use-group-grants'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import { usePersons } from '@tinycld/core/client/lib/use-persons'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import schema from '@tinycld/core/schema'
import { useState } from 'react'
import {
    canChangeShare,
    type RemoveLoss,
    removeLoss,
    SHARE_ROLES,
    type ShareRole,
} from '../lib/access'
import { showReportError } from '../lib/report-errors'
import { useReportRecord } from './use-report-record'

const CANDIDATE_LIMIT = 20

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

const DENIED = 'You cannot change who has access.'
const GONE = 'This person does not have access now.'

const TEXTS = {
    add: { rule_denied: DENIED, conflict: 'This person has access already.' },
    changeRole: { rule_denied: DENIED, not_found: GONE },
    remove: { rule_denied: DENIED },
}

/** The groups of the reader, or null until they are loaded. A guest is in no group. */
function useMyGroupIds(): ReadonlySet<string> | null {
    const members = useFerrobaseCollection({ collection: ferrobaseSchema.group_members })
    const { isGuest } = useCurrentRole()
    const mine = useMyLiveQuery(
        (q, { userId }) =>
            q.from({ member: members }).where(({ member }) => eq(member.user, userId)),
        { queryKey: ['reports.shares.my-groups'] }
    )
    if (isGuest) return new Set()
    if (!mine.isReady) return null
    return new Set((mine.data ?? []).map(member => member.group_id))
}

// The share dialog's data: the shares with a person, the grants to groups, the people search and the publish switch.
// Each change is written at once.
export function useReportShares(reportId: string) {
    const record = useReportRecord(reportId)
    const { user } = useAuth()
    const { isGuest } = useCurrentRole()
    const groupIds = useMyGroupIds()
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
        onError: showRefusal('reports.share.add', TEXTS.add),
    })
    const changeRole = useMutation({
        mutationFn: function* ({ shareId, next }: { shareId: string; next: ShareRole }) {
            yield shares.update(shareId, draft => {
                draft.role = next
            })
        },
        onError: showRefusal('reports.share.role', TEXTS.changeRole),
    })
    const remove = useMutation({
        mutationFn: (shareId: string) => saved(shares.delete(shareId), isGone),
        onError: showRefusal('reports.share.remove', TEXTS.remove),
    })
    const canChange = (shareId: string) =>
        record.access.canShare &&
        canChangeShare(shareId, {
            isOwner: record.access.isOwner,
            userId: user.id,
            shares: record.shares,
            groupIds,
        })
    const { record: ownerRow } = useRecord(useUsers(), owner)
    // A removal that takes the report away waits for the answer of the dialog
    const [asking, setAsking] = useState<{ loss: RemoveLoss; run: () => void } | null>(null)
    const askOrRun = (shareId: string, run: () => void) => {
        const loss = removeLoss(shareId, {
            isOwner: record.access.isOwner,
            userId: user.id,
            published: record.record?.published === true,
            ownerRemoved: ownerRow?.deleted === true,
            shares: record.shares,
            groupIds,
        })
        if (loss) setAsking({ loss, run })
        else run()
    }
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
        // The server's mark: a published shipped report that guests of its app read
        guestsRead: Boolean(record.record?.guest_package),
        canChange,
        // A guest reads no group, so there is none to pick
        canAddGroup: record.access.canShare && !isGuest,
        direct,
        groups: {
            ...groups,
            onRemove: (grantId: string) => askOrRun(grantId, () => groups.onRemove(grantId)),
        },
        people,
        search,
        setSearch,
        role,
        setRole,
        add: (userId: string) => add.mutate(userId),
        changeRole: (shareId: string, next: ShareRole) => changeRole.mutate({ shareId, next }),
        remove: (shareId: string) => askOrRun(shareId, () => remove.mutate(shareId)),
        removeLoss: asking?.loss ?? null,
        cancelRemove: () => setAsking(null),
        confirmRemove: () => {
            setAsking(null)
            asking?.run()
        },
        setPublished: (published: boolean) => publish.mutate(published),
    }
}

export type ReportShares = ReturnType<typeof useReportShares>
