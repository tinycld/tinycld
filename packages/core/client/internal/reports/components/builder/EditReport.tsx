// A saved report in edit mode (`?edit=1`): the builder beside its view, which previews the draft.
import { useReportCatalog } from '@tinycld/core/client/reports/hooks/useReportCatalog'
import type { ReportSpec } from '@tinycld/core/shared/internal/reports/definition/schema'
import type { CatalogSource } from '@tinycld/core/shared/internal/reports/types'
import type { ReactNode } from 'react'
import { useReportBuilder } from '../../hooks/useReportBuilder'
import type { useReportRecord } from '../../hooks/useReportRecord'
import { useReportView } from '../../hooks/useReportView'
import type { Catalog } from '../../lib/builder/columns'
import { catalogFrameState, ReportFrame } from '../ReportFrame'
import { ReportView } from '../ReportView'
import { ReportBuilderPanel } from './ReportBuilderPanel'

type RecordModel = ReturnType<typeof useReportRecord>

interface Back {
    label: string
    onBack: () => void
}

interface EditReportProps {
    record: RecordModel
    back: Back
    /** A report whose source is gone cannot be designed: its view names what is missing. */
    fallback: ReactNode
}

export function EditReport({ record, back, fallback }: EditReportProps) {
    const catalog = useReportCatalog()
    const spec = record.spec
    const base = spec ? catalog.byKey.get(spec.source) : undefined
    if (!catalog.isReady) {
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
    if (!record.record || !spec || !base) return fallback
    return <Editor record={record} spec={spec} catalog={catalog.byKey} base={base} back={back} />
}

interface EditorProps {
    record: RecordModel
    spec: ReportSpec
    catalog: Catalog
    base: CatalogSource
    back: Back
}

function Editor({ record, spec, catalog, base, back }: EditorProps) {
    const builder = useReportBuilder({
        mode: 'edit',
        catalog,
        base,
        record: record.record ?? null,
        spec,
    })
    const model = useReportView({
        reportKey: record.record?.id ?? '',
        title: builder.title || (record.record?.title ?? ''),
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
        <ReportView model={model} side={<ReportBuilderPanel builder={builder} preview={model} />} />
    )
}
