import { FerrobaseError, MAX_WRITE_WAIT_MS, newId } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { createLiveQueryCollection, eq } from '@tanstack/db'
import { isGone, saved } from '@tinycld/core/client/internal/lib/refusals'
import { inTime } from '@tinycld/core/client/internal/lib/time-limit'
import { useReportBase } from '@tinycld/core/client/internal/reports/lib/report-base'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { useOrgHref } from '@tinycld/core/client/lib/org-routes'
import { UserError } from '@tinycld/core/client/lib/user-error'
import schema from '@tinycld/core/schema'
import { copyTitle } from '../lib/hub-rows'
import { showReportError } from '../lib/report-errors'

/**
 * The writes of the hub on a saved report. The hub lists reports with no row in the store, and a write needs the row, so
 * each write holds it while it runs. The server refuses what the reader may not do.
 */
function useReportRow() {
    const reports = usePackage('core').collection(schema.reports)
    const withRow = async <T>(id: string, write: (row: ReportRow) => Promise<T>): Promise<T> => {
        const found = createLiveQueryCollection(q =>
            q.from({ report: reports }).where(({ report }) => eq(report.id, id))
        )
        try {
            const tooLate = () => new FerrobaseError('offline', 'The report did not come in time')
            const [row] = await inTime(found.toArrayWhenReady(), MAX_WRITE_WAIT_MS, tooLate)
            if (row === undefined) throw new UserError('This report does not exist now.')
            return await write(row)
        } finally {
            await found.cleanup()
        }
    }
    type ReportRow = NonNullable<ReturnType<typeof reports.get>>
    return { reports, withRow }
}

export function useRenameReport() {
    const { reports, withRow } = useReportRow()
    // No `onError`: the dialog shows the text of the server
    return useMutation({
        mutationFn: ({ id, title }: { id: string; title: string }) =>
            withRow(id, () =>
                saved(
                    reports.update(id, draft => {
                        draft.title = title
                    }),
                    () => false
                )
            ),
        onError: () => {},
    })
}

export function useHubActions() {
    const { user } = useAuth()
    const orgHref = useOrgHref()
    // The hub mounts no provider, so its Duplicate stays on core's route.
    const reportBase = useReportBase()
    const { reports, withRow } = useReportRow()
    const copy = useMutation({
        mutationFn: ({ id, title }: { id: string; title?: string }) =>
            withRow(id, async report => {
                const copyId = newId()
                await saved(
                    reports.insert({
                        id: copyId,
                        owner: user.id,
                        title: title ?? copyTitle(report.title ?? ''),
                        description: report.description,
                        spec: report.spec,
                        published: false,
                    }),
                    () => false
                )
                return copyId
            }),
        // A push, so Back returns to where the copy was made.
        onSuccess: id => openPage(orgHref(`${reportBase}/[id]`, { id })),
        onError: showReportError('reports.duplicate', 'Could not copy the report'),
    })
    const remove = useMutation({
        mutationFn: (id: string) => withRow(id, () => saved(reports.delete(id), isGone)),
        onError: showReportError('reports.delete', 'Could not delete the report'),
    })
    const publish = useMutation({
        mutationFn: ({ id, published }: { id: string; published: boolean }) =>
            withRow(id, () =>
                saved(
                    reports.update(id, draft => {
                        draft.published = published
                    }),
                    () => false
                )
            ),
        onError: showReportError('reports.publish', 'Could not change who sees the report'),
    })
    return {
        /** With no `title`, the copy is "Copy of …". */
        duplicate: (id: string, title?: string) => copy.mutate({ id, title }),
        remove: (id: string) => remove.mutate(id),
        setPublished: (id: string, published: boolean) => publish.mutate({ id, published }),
        isPending: copy.isPending || remove.isPending || publish.isPending,
    }
}

export type HubActions = ReturnType<typeof useHubActions>
