// A saved report in edit mode (`?edit=1`): the builder beside its view, which previews the draft.
import { useReportCatalog } from '@tinycld/core/client/reports/hooks/use-report-catalog'
import type { ReportSpec } from '@tinycld/core/shared/internal/reports/definition/schema'
import type { CatalogSource } from '@tinycld/core/shared/internal/reports/types'
import type { ReactNode } from 'react'
import { useLatch } from '../../hooks/use-latch'
import { useReportBuilder } from '../../hooks/use-report-builder'
import type { SavedReport, useReportRecord } from '../../hooks/use-report-record'
import { useReportView } from '../../hooks/use-report-view'
import type { Catalog } from '../../lib/builder/columns'
import type { reportTermsGate } from '../../lib/hub-rows'
import { lostNotice } from '../../lib/lost-notice'
import { catalogFrameState, ReportFrame } from '../ReportFrame'
import { ReportView } from '../ReportView'
import { ReportBuilderPanel } from './ReportBuilderPanel'

type RecordModel = ReturnType<typeof useReportRecord>

interface Back {
    label: string
    onBack: () => void
}

/** What the builder opened on. */
interface Opened {
    record: SavedReport
    spec: ReportSpec
    catalog: Catalog
    base: CatalogSource
}

interface EditReportProps {
    record: RecordModel
    terms: ReturnType<typeof reportTermsGate>
    back: Back
    /**
     * What shows while the builder cannot open: the report's view, which names what is missing, or the frame of a
     * report that the user cannot open.
     */
    fallback: ReactNode
}

export function EditReport({ record, terms, back, fallback }: EditReportProps) {
    const catalog = useReportCatalog()
    const spec = record.spec
    const base = spec ? catalog.byKey.get(spec.source) : undefined
    const canOpen = record.state === 'ready' && terms === 'open' && record.access.canEdit
    const opened = useLatch<Opened>(
        canOpen && record.record && spec && base
            ? { record: record.record, spec, base, catalog: catalog.byKey }
            : null
    )
    if (!opened) {
        if (!canOpen || catalog.isReady) return fallback
        return (
            <ReportFrame
                title={record.record?.title ?? ''}
                state={catalogFrameState(catalog)}
                onBack={back.onBack}
                backLabel={back.label}
                onRetry={catalog.retry}
            />
        )
    }
    const lost = lostNotice({
        state: record.state,
        isClosed: terms === 'closed',
        canEdit: record.access.canEdit,
        isReadable: spec !== null,
    })
    return <Editor opened={opened} record={record} lost={lost} back={back} />
}

interface EditorProps {
    opened: Opened
    record: RecordModel
    lost: string | null
    back: Back
}

function Editor({ opened, record, lost, back }: EditorProps) {
    const builder = useReportBuilder({
        mode: 'edit',
        catalog: opened.catalog,
        base: opened.base,
        record: opened.record,
        spec: opened.spec,
        current: record.record,
    })
    const model = useReportView({
        reportKey: opened.record.id,
        title: builder.title || (opened.record.title ?? ''),
        defs: builder.previewSpec?.params ?? [],
        source: builder.previewSpec ? { kind: 'draft', spec: builder.previewSpec } : null,
        access: record.access,
        broken: null,
        isEditing: true,
        onBack: back.onBack,
        backLabel: back.label,
        spec: builder.previewSpec,
    })
    return (
        <ReportView
            model={model}
            side={<ReportBuilderPanel builder={builder} preview={model} lost={lost} />}
        />
    )
}
