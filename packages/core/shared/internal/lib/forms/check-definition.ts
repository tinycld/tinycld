import {
    actionSchemas,
    type CheckedDefinition,
    CUSTOM_KINDS,
    conditionSchema,
    type DefinitionIssue,
    definitionIssues,
    definitionSchema,
    EXPRESSION_HELP,
    expressionSchema,
    FIELD_KINDS,
    type FormDefinition,
    fieldSchema,
    hostAllowsColumnKind,
    keySchema,
    pageSchema,
    type RuleAction,
    ruleSchema,
    TABLE_COLUMN_KINDS,
    validateDefinitionForHost,
} from '@tinycld/core/shared/internal/lib/forms/definition-schema'
import { listNames, shown } from '@tinycld/core/shared/internal/lib/forms/messages'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'
import type { z } from 'zod'

// A definition is a few levels deep, and only a formula goes deeper. The schema of a formula calls itself, so a
// document that is deep enough ends the stack.
const MAX_DEPTH = 100
/**
 * The most options, rules, fields, parts of formulas and values that a form has together: a limit of the form engine.
 * Each wrong entry gets a problem, and the hook of `core/forms` has a small time limit, so a definition with more is
 * refused before any entry is read.
 *
 * Measured on the development Mac: with 2,000 entries, wrong ones (`0` as fields, `{}` as options) and the valid parts of a formula pass with 50 ms for the hook. With 3,000, the wrong options do not.
 */
export const MAX_ENTRIES = 2000
// So the answer to a large wrong document stays small
const MAX_PATHS_OF_ONE_KIND = 20
const MAX_MESSAGES_AT_ONE_PATH = 20

const { shape } = definitionSchema

type Path = (string | number)[]

export interface DefinitionCheck {
    definition: FormDefinition | null
    /** Each problem by its path, `definition.<path>`. */
    problems: Record<string, string>
}

/** Paths that differ only in an index, or in the key of a default, are problems of one kind. */
function kindOf(path: PropertyKey[]): string {
    return path
        .map((part, i) => (typeof part === 'number' || path[i - 1] === 'defaults' ? '*' : part))
        .map(String)
        .join('.')
}

/** Collects the problems, so one refused save names all of them. */
function problemList(host: FormHostDef) {
    // For the hint of a wrong column kind, which must not name a kind that the host then refuses
    const columnKinds = TABLE_COLUMN_KINDS.filter(kind => hostAllowsColumnKind(host, kind))
    const byPath = new Map<string, Set<string>>()
    const pathsOfKind = new Map<string, number>()
    const unlisted = new Set<string>()
    const overflow = new Map<string, Set<string>>()
    const add = (path: PropertyKey[], message: string) => {
        const key = ['definition', ...path].map(String).join('.')
        let messages = byPath.get(key)
        if (!messages) {
            const kind = kindOf(path)
            const count = pathsOfKind.get(kind) ?? 0
            if (count >= MAX_PATHS_OF_ONE_KIND) {
                unlisted.add(key)
                return
            }
            pathsOfKind.set(kind, count + 1)
            messages = new Set()
            byPath.set(key, messages)
        }
        if (messages.size < MAX_MESSAGES_AT_ONE_PATH || messages.has(message)) messages.add(message)
        else overflow.set(key, (overflow.get(key) ?? new Set()).add(message))
    }
    const atPath = (key: string, messages: Set<string>) => {
        const others = overflow.get(key)?.size
        return [...messages, ...(others ? [`and ${others} more`] : [])].join('; ')
    }
    return {
        columnKinds,
        add,
        addIssue: ({ path, message, hint }: DefinitionIssue) =>
            add(path, hint ? `${message}. ${hint}` : message),
        isEmpty: () => byPath.size === 0,
        all: () => {
            const problems = Object.fromEntries(
                [...byPath].map(([key, messages]) => [key, atPath(key, messages)])
            )
            if (unlisted.size === 0) return problems
            const note = `${unlisted.size} more problems are not listed`
            const own = problems.definition
            return { ...problems, definition: own ? `${own}; ${note}` : note }
        },
    }
}
type Problems = ReturnType<typeof problemList>

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const isKey = (value: unknown): value is string => keySchema.safeParse(value).success

function isDeeperThan(value: unknown, levels: number): boolean {
    if (typeof value !== 'object' || value === null) return false
    return levels === 0 || Object.values(value).some(child => isDeeperThan(child, levels - 1))
}

/** True when the lists of a value, and the keys of its `defaults`, have more than MAX_ENTRIES entries together. */
function hasTooManyEntries(raw: unknown): boolean {
    let left = MAX_ENTRIES
    if (isObject(raw) && isObject(raw.defaults)) left -= Object.keys(raw.defaults).length
    const count = (value: unknown) => {
        if (typeof value !== 'object' || value === null) return
        if (Array.isArray(value)) left -= value.length
        if (left >= 0) Object.values(value).forEach(count)
    }
    count(raw)
    return left < 0
}

function valueAt(value: unknown, path: PropertyKey[]): unknown {
    return path.reduce<unknown>(
        (at, part) => (typeof at === 'object' && at !== null ? Reflect.get(at, part) : undefined),
        value
    )
}

/** The message of zod, with the bad value and what is allowed. */
function explain(issue: z.core.$ZodIssue, input: unknown, columnKinds: string[]): string {
    const value = valueAt(input, issue.path)
    const allowed =
        issue.code === 'invalid_value' ? `Use: ${listNames(issue.values.map(String))}` : ''
    if (issue.path.at(-1) === 'kind' && issue.path.at(-3) === 'columns') {
        const kinds = `Kinds: ${listNames(columnKinds)}`
        return value === undefined
            ? `is missing. ${kinds}`
            : `${shown(value)} is not a column kind. ${kinds}`
    }
    if (value === undefined) return allowed ? `is missing. ${allowed}` : 'is missing'
    if (allowed) return `${shown(value)} is not valid. ${allowed}`
    // A list that is too short has its own text in the schema
    if (issue.code === 'too_small' && issue.origin === 'array') return issue.message
    return `${shown(value)}: ${issue.message}`
}

/** Parses one part of the definition, and gives its problems their place in the whole. */
function read<Output>(
    schema: z.ZodType<Output>,
    value: unknown,
    path: Path,
    problems: Problems
): Output | undefined {
    const parsed = schema.safeParse(value)
    if (parsed.success) return parsed.data
    for (const issue of parsed.error.issues)
        problems.add([...path, ...issue.path], explain(issue, value, problems.columnKinds))
    return undefined
}

function readList<Output>(
    value: unknown,
    path: Path,
    problems: Problems,
    element: (item: unknown, path: Path) => Output
): Output[] {
    if (!Array.isArray(value)) {
        problems.add(path, value === undefined ? 'is missing' : 'Give a list')
        return []
    }
    // Not `map`, which passes over a hole: a hole is an item with a problem
    return Array.from(value, (item, index) => element(item, [...path, index]))
}

function readObject(value: unknown, path: Path, problems: Problems) {
    if (isObject(value)) return value
    problems.add(path, value === undefined ? 'is missing' : 'Give an object')
    return undefined
}

function hasFieldKind(
    field: Record<string, unknown>,
    path: Path,
    host: FormHostDef,
    problems: Problems
): boolean {
    if ((FIELD_KINDS as readonly unknown[]).includes(field.kind)) return true
    const names = listNames([...(host.kinds ?? CUSTOM_KINDS)])
    const kinds = `Kinds: ${names}; or builtin for a built-in field`
    problems.add(
        [...path, 'kind'],
        field.kind === undefined
            ? `is missing. ${kinds}`
            : `${shown(field.kind)} is not a field kind. ${kinds}`
    )
    return false
}

function readField(raw: unknown, path: Path, host: FormHostDef, problems: Problems) {
    const unread = () => {
        const key = isObject(raw) && isKey(raw.key) ? raw.key : ''
        const isBuiltin = key !== '' && isObject(raw) && raw.kind === 'builtin'
        return { key, kind: 'unread' as const, isBuiltin }
    }
    const field = readObject(raw, path, problems)
    if (!field) return unread()
    if (!hasFieldKind(field, path, host, problems)) {
        read(keySchema, field.key, [...path, 'key'], problems)
        return unread()
    }
    return read(fieldSchema, field, path, problems) ?? unread()
}

/** What a rule action can name, for the message of a wrong target. */
interface Targets {
    fields: string
    pages: string
}

function keysOf(list: unknown): string[] {
    if (!Array.isArray(list)) return []
    return list.flatMap(item => (isObject(item) && isKey(item.key) ? [item.key] : []))
}

/** A show or a hide names one field or one page; the union of the two says only "Invalid input". */
function readTargetAction(
    name: 'show' | 'hide',
    action: Record<string, unknown>,
    path: Path,
    problems: Problems,
    targets: Targets
) {
    const parsed = actionSchemas[name].safeParse(action)
    if (parsed.success) return parsed.data
    const named = (['field', 'page'] as const).filter(part => action[part] !== undefined)
    const [part] = named
    if (part === undefined || named.length > 1) {
        problems.add(path, `${name} needs one field or one page`)
        return undefined
    }
    const list = part === 'field' ? `Fields: ${targets.fields}` : `Pages: ${targets.pages}`
    const fault = keySchema.safeParse(action[part]).error?.issues[0]?.message
    problems.add([...path, part], `${shown(action[part])} is not a valid key. ${fault}. ${list}`)
    return undefined
}

function readExpression(value: unknown, path: Path, problems: Problems): boolean {
    const isExpression = expressionSchema.safeParse(value).success
    if (!isExpression) problems.add(path, `${shown(value)} ${EXPRESSION_HELP}`)
    return isExpression
}

function readAction(raw: unknown, path: Path, problems: Problems, targets: Targets) {
    const action = readObject(raw, path, problems)
    if (!action) return undefined
    const names = Object.keys(actionSchemas)
    const name = action.action as keyof typeof actionSchemas
    if (!names.includes(name)) {
        const actions = `Actions: ${listNames(names)}`
        problems.add(
            [...path, 'action'],
            action.action === undefined
                ? `is missing. ${actions}`
                : `${shown(action.action)} is not a rule action. ${actions}`
        )
        return undefined
    }
    if (name === 'show' || name === 'hide')
        return readTargetAction(name, action, path, problems, targets)
    if (name !== 'set_value') return read<RuleAction>(actionSchemas[name], action, path, problems)
    const isExpression =
        action.value === undefined || readExpression(action.value, [...path, 'value'], problems)
    // The rest of the action is read without a value that has its problem already
    const rest = isExpression ? action : { ...action, value: undefined }
    return read(actionSchemas.set_value, rest, path, problems)
}

function readRule(raw: unknown, path: Path, problems: Problems, targets: Targets) {
    const rule = readObject(raw, path, problems)
    if (!rule) return { when: [], actions: [] }
    const key = read(ruleSchema.shape.key, rule.key, [...path, 'key'], problems)
    read(ruleSchema.shape.match, rule.match, [...path, 'match'], problems)
    const readFilled = <Output>(
        part: 'when' | 'actions',
        element: (item: unknown, path: Path) => Output
    ) => {
        const list = rule[part]
        // The text of an empty list is that of the schema
        if (Array.isArray(list) && list.length === 0)
            read<unknown>(ruleSchema.shape[part], list, [...path, part], problems)
        return readList(list, [...path, part], problems, element)
    }
    const when = readFilled('when', (item, at) => read(conditionSchema, item, at, problems))
    const actions = readFilled('actions', (item, at) => readAction(item, at, problems, targets))
    return { key, when, actions }
}

/** The value of a part that the schema fills when it is absent. */
function orDefault(schema: z.ZodType, value: unknown): unknown {
    return value === undefined ? schema.parse(undefined) : value
}

function readDefaults(raw: unknown, problems: Problems): Record<string, unknown> {
    const defaults = readObject(orDefault(shape.defaults, raw), ['defaults'], problems) ?? {}
    for (const [key, value] of Object.entries(defaults)) {
        read(keySchema, key, ['defaults', key], problems)
        readExpression(value, ['defaults', key], problems)
    }
    return defaults
}

function readSubmit(raw: unknown, problems: Problems) {
    const submit = readObject(orDefault(shape.submit, raw), ['submit'], problems)
    if (!submit) return { required: [] }
    const list = orDefault(shape.submit.unwrap().shape.required, submit.required)
    const required = readList(list, ['submit', 'required'], problems, (item, at) =>
        read(keySchema, item, at, problems)
    )
    return { required }
}

function readPages(raw: unknown, problems: Problems) {
    if (Array.isArray(raw) && raw.length === 0) read(shape.pages, raw, ['pages'], problems)
    return readList(raw, ['pages'], problems, (item, at) => {
        const page = read(pageSchema, item, at, problems)
        // A page with a wrong title is still a page that a field can name
        return { key: page?.key ?? (isObject(item) && isKey(item.key) ? item.key : '') }
    })
}

/** Reads a wrong definition part by part, so a problem in one part does not hide the others. */
function readDefinition(
    raw: Record<string, unknown>,
    host: FormHostDef,
    problems: Problems
): CheckedDefinition {
    read(shape.version, raw.version, ['version'], problems)
    const pages = readPages(raw.pages, problems)
    const fields = readList(raw.fields, ['fields'], problems, (item, at) =>
        readField(item, at, host, problems)
    )
    const targets = { fields: listNames(keysOf(raw.fields)), pages: listNames(keysOf(raw.pages)) }
    const rules = readList(orDefault(shape.rules, raw.rules), ['rules'], problems, (item, at) =>
        readRule(item, at, problems, targets)
    )
    return {
        pages,
        fields,
        rules,
        defaults: readDefaults(raw.defaults, problems),
        submit: readSubmit(raw.submit, problems),
    }
}

/**
 * The parse of the whole, or null when it has more problems than zod can collect: zod passes the problems of a part to
 * a call as arguments, and a call takes a limited number.
 */
function parseWhole(raw: unknown) {
    try {
        return definitionSchema.safeParse(raw)
    } catch (error) {
        if (error instanceof RangeError) return null
        throw error
    }
}

/**
 * Checks a stored or a submitted definition against its host. It gives the parsed definition, or each problem with its
 * path, also for a value that is no definition at all.
 */
export function definitionProblems(raw: unknown, host: FormHostDef): DefinitionCheck {
    const problems = problemList(host)
    const refused = () => ({ definition: null, problems: problems.all() })
    if (isDeeperThan(raw, MAX_DEPTH)) {
        problems.add([], 'The definition is nested too deeply')
        return refused()
    }
    if (hasTooManyEntries(raw)) {
        problems.add(
            [],
            `The form has too many parts. It can have at most ${MAX_ENTRIES} options, rules, fields and values together.`
        )
        return refused()
    }
    const parsed = parseWhole(raw)
    if (!parsed) {
        problems.add([], 'The definition has too many wrong values to list')
        return refused()
    }
    if (parsed.success && validateDefinitionForHost(parsed.data, host).length === 0)
        return { definition: parsed.data, problems: {} }
    const definition = readObject(raw, [], problems)
    if (!definition) return refused()
    const checked = readDefinition(definition, host, problems)
    for (const issue of definitionIssues(checked)) problems.addIssue(issue)
    for (const issue of validateDefinitionForHost(checked, host)) problems.addIssue(issue)
    // A refusal always names a problem, also one that the reading by parts does not see
    if (problems.isEmpty() && !parsed.success)
        for (const issue of parsed.error.issues)
            problems.add(issue.path, explain(issue, raw, problems.columnKinds))
    return refused()
}
