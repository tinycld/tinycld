import { useFerrobaseCollection, usePackage } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import schema from '@tinycld/core/schema'
import { parseBroken } from '@tinycld/core/shared/internal/reports/definition/broken'
import { useMemo } from 'react'
import { NO_ACCESS, reportAccess } from '../lib/access'
import { readStoredDefinition } from '../lib/stored-definition'

export type RecordState = 'loading' | 'error' | 'missing' | 'ready'

function recordState(input: {
    isError: boolean
    isLoading: boolean
    hasRecord: boolean
}): RecordState {
    if (input.isError) return 'error'
    if (input.isLoading) return 'loading'
    return input.hasRecord ? 'ready' : 'missing'
}

// One saved report, live, with what the reader may do with it. The record leaves
// the store when the reader loses access, so a removed share shows at once.
export function useReportRecord(reportId: string) {
    const { user } = useAuth()
    const core = usePackage('core')
    const reports = core.collection(schema.reports)
    const shares = core.collection(schema.report_shares)
    const members = useFerrobaseCollection({ collection: ferrobaseSchema.group_members })
    const role = useCurrentRole()
    const recordQuery = useLiveQuery({
        queryKey: ['reports.record', reportId],
        query: q =>
            q
                .from({ report: reports })
                .where(({ report }) => eq(report.id, reportId))
                .findOne(),
    })
    // Each share that the reader may read: a manager of the report reads the shares of others too
    const sharesQuery = useLiveQuery({
        queryKey: ['reports.shares', reportId],
        query: q => q.from({ share: shares }).where(({ share }) => eq(share.report, reportId)),
    })
    const groupsQuery = useMyLiveQuery(
        (q, { userId }) =>
            q.from({ member: members }).where(({ member }) => eq(member.user, userId)),
        { queryKey: ['reports.my-groups'] }
    )
    const record = recordQuery.data
    const myGroups = new Set((groupsQuery.data ?? []).map(member => member.group_id))
    const roles = (sharesQuery.data ?? [])
        .filter(
            share =>
                share.user === user.id || Boolean(share.group_id && myGroups.has(share.group_id))
        )
        .flatMap(share => share.role ?? [])
    // The type of the schema says that each field can be absent; no read rule hides one
    const access = record
        ? reportAccess({
              owner: record.owner ?? '',
              published: record.published === true,
              shippedKey: record.shipped_key ?? null,
              userId: user.id,
              roles,
              isAdmin: role.isAdmin,
          })
        : NO_ACCESS
    const queries = [recordQuery, sharesQuery, groupsQuery]
    const state = recordState({
        isError: queries.some(query => query.isLoadingError || query.isCrashed) || role.isError,
        isLoading: queries.some(query => !query.isReady) || !role.isReady,
        hasRecord: record !== undefined,
    })
    const retry = () => {
        Promise.all([
            reloadQuery(reports, recordQuery.collection),
            reloadQuery(shares, sharesQuery.collection),
            reloadQuery(members, groupsQuery.collection),
            role.retry(),
        ]).catch(error => logFailure('reports.record', error))
    }
    // Read once per stored value, so the builder's defaults keep their identity
    // across renders.
    const storedSpec = record?.spec
    const storedBroken = record?.broken
    const spec = useMemo(() => readStoredDefinition(storedSpec), [storedSpec])
    const broken = useMemo(() => parseBroken(storedBroken), [storedBroken])
    return {
        record,
        spec,
        broken,
        access,
        state,
        retry,
    }
}

export type SavedReport = NonNullable<ReturnType<typeof useReportRecord>['record']>
