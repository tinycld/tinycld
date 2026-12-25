import { DEFAULT_DISPLAY, type NumberFormat, typedLabelText } from './format'
import { type ChoiceLabels, groupLabelKey } from './params'
import type { ParamOption, ParamOptionGroup, ParamOptionsPage } from './types'

const NUMERIC_LABELS = new Set(['number', 'money', 'percent'])

/**
 * An option's or a group's label as it is shown: a typed label (a number, an amount,
 * a percent, a date) formatted as a cell of its type, an amount with its currency.
 * The engine gives the stored value as text ("500000", "2019-02-10 00:00:00.000Z").
 */
export function optionText(
    option: ParamOption | ParamOptionGroup,
    format: NumberFormat = DEFAULT_DISPLAY
): string {
    const { type, label } = option
    if (!type) return label
    const value = NUMERIC_LABELS.has(type) ? Number(label) : label
    if (typeof value === 'number' && !Number.isFinite(value)) return label
    return typedLabelText(type, value, option.currency ?? '', format)
}

/** The shown labels of the options and groups in these pages, filed as the chips read them. */
export function labelsOfPages(
    pages: readonly ParamOptionsPage[],
    format?: NumberFormat
): ChoiceLabels {
    return new Map([
        ...pages.flatMap(page => page.options.map(o => [o.value, optionText(o, format)] as const)),
        ...pages.flatMap(page =>
            page.groups.map(g => [groupLabelKey(g.value), optionText(g, format)] as const)
        ),
    ])
}
