import type { RunFacts } from '@tinycld/core/server/internal/reports/engine/run/facts'
import {
    labelledOptions,
    optionsPage,
} from '@tinycld/core/server/internal/reports/engine/run/options'
import type { ExportReader } from '@tinycld/core/server/internal/reports/export/sheet'
import { formatDateTimeAt } from '@tinycld/core/shared/internal/reports/date-time'
import { DEFAULT_DISPLAY } from '@tinycld/core/shared/internal/reports/format'
import { labelsOfPages } from '@tinycld/core/shared/internal/reports/option-labels'
import {
    type ChoiceLabels,
    choiceCount,
    NAMED_CHOICES,
} from '@tinycld/core/shared/internal/reports/params'
import type { ParamOptionsPage, ResolvedParam } from '@tinycld/core/shared/internal/reports/types'

/** The labels, for the reader, of the picked choices of each param whose options come from a source. */
export async function choiceLabels(
    facts: RunFacts,
    params: readonly ResolvedParam[],
    { zone, hour12 }: ExportReader
): Promise<Map<string, ChoiceLabels>> {
    const format = {
        ...DEFAULT_DISPLAY,
        dateTime: (value: string) => formatDateTimeAt(value, zone, hour12),
    }
    const labels = new Map<string, ChoiceLabels>()
    for (const { id, unset, value, list, groups = [] } of params) {
        const plan = facts.plan.options.get(id)
        if (!plan || unset) continue
        const values = list ?? (typeof value === 'string' ? [value] : [])
        // More choices are counted, and not named
        if (choiceCount({ values, groups }) > NAMED_CHOICES) continue
        const page: ParamOptionsPage = {
            options: values.length > 0 ? await labelledOptions(facts, plan, values) : [],
            groups: groups.length > 0 ? (await optionsPage(facts, plan, { limit: 1 })).groups : [],
        }
        labels.set(id, labelsOfPages([page], format))
    }
    return labels
}
