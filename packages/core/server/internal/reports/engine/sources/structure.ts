// The first check of a source. The other checks read the lists and the objects of a source, also those of another source, so
// they get only a source that has no problem here. The build of a package does not check its types, so a source can have any
// form.

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

function* textProblems(value: unknown, path: string) {
    if (typeof value !== 'string') yield `\`${path}\` is no text`
}

function* objectProblems(value: unknown, path: string) {
    if (!isObject(value)) yield `\`${path}\` is no object`
}

function* listProblems(
    value: unknown,
    path: string,
    entryProblems: (entry: Readonly<Record<string, unknown>>, path: string) => Iterable<string>
) {
    if (!Array.isArray(value)) {
        yield `\`${path}\` is no list`
        return
    }
    for (const [index, entry] of value.entries()) {
        const name = `${path}.${index}`
        if (isObject(entry)) yield* entryProblems(entry, name)
        else yield `\`${name}\` is no object`
    }
}

const noProblems = () => []

function* fieldProblems(
    { key, column, aggregates, options }: Readonly<Record<string, unknown>>,
    path: string
) {
    yield* textProblems(key, `${path}.key`)
    if (column !== undefined) yield* textProblems(column, `${path}.column`)
    if (aggregates !== undefined && !Array.isArray(aggregates))
        yield `\`${path}.aggregates\` is no list`
    if (options !== undefined) yield* listProblems(options, `${path}.options`, noProblems)
}

function* linkProblems({ key }: Readonly<Record<string, unknown>>, path: string) {
    yield* textProblems(key, `${path}.key`)
}

function* partProblems(
    { collection, columns, values }: Readonly<Record<string, unknown>>,
    path: string
) {
    yield* textProblems(collection, `${path}.collection`)
    if (columns !== undefined) yield* objectProblems(columns, `${path}.columns`)
    if (values !== undefined) yield* objectProblems(values, `${path}.values`)
}

/** Each list, object and text that is not there or has another type. */
export function* structureProblems(source: object) {
    const given: Readonly<Record<string, unknown>> = { ...source }
    const { reads, fields, links, aliases, watch, slowRule, maskedColumns } = given
    if (!isObject(reads)) yield '`reads` is no object'
    else if ('parts' in reads) yield* listProblems(reads.parts, 'reads.parts', partProblems)
    else yield* textProblems(reads.collection, 'reads.collection')
    yield* listProblems(fields, 'fields', fieldProblems)
    yield* listProblems(links, 'links', linkProblems)
    if (aliases !== undefined) yield* objectProblems(aliases, 'aliases')
    if (watch !== undefined && !Array.isArray(watch)) yield '`watch` is no list'
    if (maskedColumns !== undefined && !Array.isArray(maskedColumns))
        yield '`maskedColumns` is no list'
    if (slowRule !== undefined) yield* textProblems(slowRule, 'slowRule')
}
