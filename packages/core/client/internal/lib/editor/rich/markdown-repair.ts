/**
 * Checks on the markdown string of the serializer of `@tiptap/markdown`.
 *
 * Code spans are not repaired here: a broken span does not say in the string
 * where it ends. `getEditorMarkdown` (editor-markdown.ts) writes them correctly
 * from the document.
 */

/** A line that looks like a GFM table row. */
function isTableRow(line: string): boolean {
    return line.trimStart().startsWith('|') && line.trimEnd().endsWith('|')
}

/** A table's delimiter row (`| --- | --- |`). */
function isDelimiterRow(line: string): boolean {
    return /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(line)
}

/**
 * Table-pipe damage is detectable but NOT repairable from the emitted string.
 *
 * The serializer does not escape a pipe in the plain text of a cell, so the row
 * gains a column and there is no way to tell which pipe was the author's:
 * `| pipe | inside | plain |` in a two-column table could be `pipe | inside` +
 * `plain`, or `pipe` + `inside | plain`. Guessing corrupts the table in a new
 * way half the time, which is worse than the original bug because it looks
 * deliberate.
 *
 * So this reports rather than rewrites. The real fix is upstream. The output of
 * the editor is content that a person just typed, so they see the damage at once
 * and can correct it by hand.
 */
export function findDamagedTableRows(markdown: string): string[] {
    const lines = markdown.split('\n')
    const damaged: string[] = []

    for (let i = 0; i < lines.length; i++) {
        if (!isDelimiterRow(lines[i])) continue
        const columns = splitRow(lines[i]).length
        if (columns === 0) continue
        for (const rowIndex of tableRowIndexes(lines, i)) {
            if (splitRow(lines[rowIndex]).length > columns) {
                damaged.push(lines[rowIndex])
            }
        }
    }
    return damaged
}

/** Row indexes belonging to the table whose delimiter row sits at delimiter. */
function tableRowIndexes(lines: string[], delimiter: number): number[] {
    const indexes: number[] = []
    if (delimiter > 0 && isTableRow(lines[delimiter - 1])) indexes.push(delimiter - 1)
    for (let i = delimiter + 1; i < lines.length && isTableRow(lines[i]); i++) {
        indexes.push(i)
    }
    return indexes
}

/** Split a table row into cells on unescaped pipes. */
function splitRow(line: string): string[] {
    const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
    const cells: string[] = []
    let current = ''
    for (let i = 0; i < trimmed.length; i++) {
        const char = trimmed[i]
        if (char === '\\' && trimmed[i + 1] === '|') {
            current += '\\|'
            i++
            continue
        }
        if (char === '|') {
            cells.push(current)
            current = ''
            continue
        }
        current += char
    }
    cells.push(current)
    return cells
}

/**
 * Returns the string unchanged. No defect of the serializer is now repaired
 * from the string. For the markdown of an editor, use `getEditorMarkdown`.
 */
export function repairMarkdown(markdown: string): string {
    return markdown
}
