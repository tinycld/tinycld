import { useWatch } from '@tinycld/core/client/ui/form'
import type { Problem } from '@tinycld/core/shared/internal/reports/types'
import { useBuilderError } from '../../hooks/use-builder-error'
import type { ReportBuilder } from '../../hooks/use-report-builder'
import { BuilderSection } from './BuilderSection'
import { ConditionTree } from './ConditionTree'

// The report's filter: which rows the report reads. The form's refusals (a value to
// enter) show above the conditions; the server's show in the section's problems.
export function FilterSection({
    builder,
    problems,
}: {
    builder: ReportBuilder
    problems: Problem[]
}) {
    const root = useWatch({ control: builder.form.control, name: 'filter' })
    const error = useBuilderError(builder, 'filter')
    return (
        <BuilderSection title="Filter" section="filter" problems={problems} reveal={builder.reveal}>
            <ConditionTree
                builder={builder}
                root={root}
                onChange={builder.setFilter}
                baseKey={builder.base.key}
                testID="report-builder-filter"
                error={error}
            />
        </BuilderSection>
    )
}
