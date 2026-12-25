// The styles of the Excel file: one for each weight, rule and number format that the file can use.

export const MONEY_FORMAT = '#,##0.00'
export const DATE_FORMAT = 'yyyy-mm-dd'
export const DATE_TIME_FORMAT = 'yyyy-mm-dd hh:mm'
export const RULES = ['', 'thin', 'medium'] as const
export type Rule = (typeof RULES)[number]

export function percentFormat(places: number): string {
    return places <= 0 ? '0%' : `0.${'0'.repeat(places)}%`
}

// The ids of the formats that Excel has; an own format starts at 164.
const BUILT_IN: Readonly<Record<string, number>> = {
    '': 0,
    [MONEY_FORMAT]: 4,
    '0%': 9,
    '0.00%': 10,
}
const FIRST_OWN_ID = 164

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const FONT = '<sz val="11"/><name val="Calibri"/>'

/** The styles part for these number formats, and `of`, the style index of a cell. */
export function sheetStyles(formats: readonly string[]) {
    const all = [...new Set(['', ...formats])]
    const own = all.filter(format => BUILT_IN[format] === undefined)
    const idOf = (format: string) => BUILT_IN[format] ?? FIRST_OWN_ID + own.indexOf(format)
    const of = (format: string, isBold: boolean, rule: Rule) =>
        all.indexOf(format) * RULES.length * 2 + RULES.indexOf(rule) * 2 + (isBold ? 1 : 0)

    const numFmts = own
        .map(code => `<numFmt numFmtId="${idOf(code)}" formatCode="${code}"/>`)
        .join('')
    const borders = RULES.map(rule =>
        rule
            ? `<border><left/><right/><top style="${rule}"/><bottom/><diagonal/></border>`
            : '<border><left/><right/><top/><bottom/><diagonal/></border>'
    ).join('')
    const xfs = all
        .flatMap(format =>
            RULES.flatMap((_, border) =>
                [0, 1].map(
                    font =>
                        `<xf numFmtId="${idOf(format)}" fontId="${font}" fillId="0" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>`
                )
            )
        )
        .join('')
    const xml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="${MAIN}">` +
        (numFmts ? `<numFmts count="${own.length}">${numFmts}</numFmts>` : '') +
        `<fonts count="2"><font>${FONT}</font><font><b/>${FONT}</font></fonts>` +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        `<borders count="${RULES.length}">${borders}</borders>` +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        `<cellXfs count="${all.length * RULES.length * 2}">${xfs}</cellXfs>` +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
    return { xml, of }
}
