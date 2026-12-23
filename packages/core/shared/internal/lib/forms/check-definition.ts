import {
    actionSchemas,
    type CheckedDefinition,
    CUSTOM_KINDS,
    conditionSchema,
    type DefinitionIssue,
    definitionIssues,
    definitionSchema,
    expressionSchema,
    FIELD_KINDS,
    type FormDefinition,
    fieldSchema,
    keySchema,
    pageSchema,
    type RuleAction,
    ruleSchema,
    TABLE_COLUMN_KINDS,
    validateDefinitionForHost,
} from '@tinycld/core/shared/lib/forms/definition'
import type { FormHostDef } from '@tinycld/core/shared/lib/forms/host'
import type { z } from 'zod'

// A definition is a few levels deep, and only a formula goes deeper. The schema of a formula calls itself, so a
// document that is deep enough ends the stack.
const MAX_DEPTH = 100

const BAD_KEY =
    'is not a valid key. Use 1 to 40 lowercase letters, digits or _, starting with a letter'
const BAD_EXPRESSION =
    'is not a value or a supported expression. Use a literal, {"today":[]}, {"me":[]} or ' +
    '{"addDays":[<date or {"today":[]}>, <whole days>]}'

type Path = (string | number)[]

export interface DefinitionCheck {
    definition: FormDefinition | null
    /** Each problem by its path, `definition.<path>`. */
    problems: Record<string, string>
}

/** Collects the problems, so one refused save names all of them. */
function problemList() {
    const byPath = new Map<string, Set<string>>()
    const add = (path: PropertyKey[], message: string) => {
        const key = ['definition', ...path].map(String).join('.')
        byPath.set(key, (byPath.get(key) ?? new Set()).add(message))
    }
    return {
        add,
        addIssue: ({ path, message, hint }: DefinitionIssue) =>
            add(path, hint ? `${message}. ${hint}` : message),
        isEmpty: () => byPath.size === 0,
        all: () =>
            Object.fromEntries(
                [...byPath].map(([key, messages]) => [key, [...messages].join('; ')])
            ),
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

function valueAt(value: unknown, path: PropertyKey[]): unknown {
    return path.reduce<unknown>(
        (at, part) => (typeof at === 'object' && at !== null ? Reflect.get(at, part) : undefined),
        value
    )
}

/** The message of zod, with the bad value and what is allowed. */
function explain(issue: z.core.$ZodIssue, input: unknown): string {
    const value = JSON.stringify(valueAt(input, issue.path))
    const leaf = issue.path.at(-1)
    if (issue.code === 'invalid_value')
        return `${value} is not valid. Use: ${issue.values.join(', ')}`
    if (issue.code === 'invalid_format' && leaf === 'key') return `${value} ${BAD_KEY}`
    if (leaf === 'decimals') return `${value} is not valid. Use 0 to 6`
    if (leaf === 'kind' && issue.path.at(-3) === 'columns')
        return `${value} is not a column kind. Kinds: ${TABLE_COLUMN_KINDS.join(', ')}`
    return issue.message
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
        problems.add([...path, ...issue.path], explain(issue, value))
    return undefined
}

function readList<Output>(
    value: unknown,
    path: Path,
    problems: Problems,
    element: (item: unknown, path: Path) => Output
): Output[] {
    if (!Array.isArray(value)) {
        problems.add(path, 'Give a list')
        return []
    }
    return value.map((item, index) => element(item, [...path, index]))
}

function readObject(value: unknown, path: Path, problems: Problems) {
    if (isObject(value)) return value
    problems.add(path, 'Give an object')
    return undefined
}

function readField(raw: unknown, path: Path, host: FormHostDef, problems: Problems) {
    const unread = () => {
        const key = isObject(raw) && isKey(raw.key) ? raw.key : ''
        const isBuiltin = key !== '' && isObject(raw) && raw.kind === 'builtin'
        return { key, kind: 'unread' as const, isBuiltin }
    }
    const field = readObject(raw, path, problems)
    if (!field) return unread()
    if (!(FIELD_KINDS as readonly unknown[]).includes(field.kind)) {
        const kinds = (host.kinds ?? CUSTOM_KINDS).join(', ')
        problems.add(
            [...path, 'kind'],
            `${JSON.stringify(field.kind)} is not a field kind. Kinds: ${kinds}; or builtin for a built-in field`
        )
        if (!isKey(field.key))
            problems.add([...path, 'key'], `${JSON.stringify(field.key)} ${BAD_KEY}`)
        return unread()
    }
    return read(fieldSchema, field, path, problems) ?? unread()
}

function readAction(raw: unknown, path: Path, problems: Problems) {
    const action = readObject(raw, path, problems)
    if (!action) return undefined
    const names = Object.keys(actionSchemas)
    const name = action.action as keyof typeof actionSchemas
    if (!names.includes(name)) {
        problems.add(
            [...path, 'action'],
            `${JSON.stringify(action.action)} is not a rule action. Actions: ${names.join(', ')}`
        )
        return undefined
    }
    if (name === 'show' || name === 'hide') {
        const parsed = actionSchemas[name].safeParse(action)
        if (parsed.success) return parsed.data
        problems.add(path, `${name} needs one field or one page`)
        return undefined
    }
    if (name !== 'set_value') return read<RuleAction>(actionSchemas[name], action, path, problems)
    // The union of an expression says only "Invalid input", so the value has its own message
    const value = action.value ?? null
    const isExpression = expressionSchema.safeParse(value).success
    if (!isExpression)
        problems.add([...path, 'value'], `${JSON.stringify(value)} ${BAD_EXPRESSION}`)
    return read(
        actionSchemas.set_value,
        { ...action, value: isExpression ? value : null },
        path,
        problems
    )
}

function readRule(raw: unknown, path: Path, problems: Problems) {
    const rule = readObject(raw, path, problems)
    if (!rule) return { when: [], actions: [] }
    const key = read(ruleSchema.shape.key, rule.key, [...path, 'key'], problems)
    read(ruleSchema.shape.match, rule.match, [...path, 'match'], problems)
    const when = readList(rule.when, [...path, 'when'], problems, (item, at) =>
        read(conditionSchema, item, at, problems)
    )
    const actions = readList(rule.actions, [...path, 'actions'], problems, (item, at) =>
        readAction(item, at, problems)
    )
    if (Array.isArray(rule.when) && when.length === 0)
        problems.add([...path, 'when'], 'Add at least one condition')
    if (Array.isArray(rule.actions) && actions.length === 0)
        problems.add([...path, 'actions'], 'Add at least one action')
    return { key, when, actions }
}

function readDefaults(raw: unknown, problems: Problems): Record<string, unknown> {
    const defaults = readObject(raw, ['defaults'], problems) ?? {}
    for (const [key, value] of Object.entries(defaults)) {
        if (!isKey(key)) problems.add(['defaults', key], `${JSON.stringify(key)} ${BAD_KEY}`)
        if (!expressionSchema.safeParse(value).success)
            problems.add(['defaults', key], `${JSON.stringify(value)} ${BAD_EXPRESSION}`)
    }
    return defaults
}

function readSubmit(raw: unknown, problems: Problems) {
    const submit = readObject(raw, ['submit'], problems)
    if (!submit) return { required: [] }
    const required = readList(submit.required ?? [], ['submit', 'required'], problems, (item, at) =>
        read(keySchema, item, at, problems)
    )
    return { required }
}

/** Reads a wrong definition part by part, so a problem in one part does not hide the others. */
function readDefinition(
    raw: Record<string, unknown>,
    host: FormHostDef,
    problems: Problems
): CheckedDefinition {
    if (raw.version !== 1)
        problems.add(['version'], `version ${JSON.stringify(raw.version)} is not supported. Use 1`)
    const pages = readList(raw.pages, ['pages'], problems, (item, at) => {
        const page = read(pageSchema, item, at, problems)
        // A page with a wrong title is still a page that a field can name
        return { key: page?.key ?? (isObject(item) && isKey(item.key) ? item.key : '') }
    })
    if (Array.isArray(raw.pages) && pages.length === 0)
        problems.add(['pages'], 'Add at least one page, for example {"key":"main","title":"Main"}')
    return {
        pages,
        fields: readList(raw.fields, ['fields'], problems, (item, at) =>
            readField(item, at, host, problems)
        ),
        rules: readList(raw.rules === undefined ? [] : raw.rules, ['rules'], problems, (item, at) =>
            readRule(item, at, problems)
        ),
        defaults: readDefaults(raw.defaults === undefined ? {} : raw.defaults, problems),
        submit: readSubmit(raw.submit === undefined ? {} : raw.submit, problems),
    }
}

/**
 * Checks a stored or a submitted definition against its host. It gives the parsed definition, or each problem with its
 * path, also for a value that is no definition at all.
 */
export function definitionProblems(raw: unknown, host: FormHostDef): DefinitionCheck {
    const problems = problemList()
    const refused = () => ({ definition: null, problems: problems.all() })
    if (isDeeperThan(raw, MAX_DEPTH)) {
        problems.add([], 'The definition is nested too deeply')
        return refused()
    }
    const parsed = definitionSchema.safeParse(raw)
    if (parsed.success && validateDefinitionForHost(parsed.data, host).length === 0)
        return { definition: parsed.data, problems: {} }
    const definition = readObject(raw, [], problems)
    if (!definition) return refused()
    const checked = readDefinition(definition, host, problems)
    for (const issue of definitionIssues(checked)) problems.addIssue(issue)
    for (const issue of validateDefinitionForHost(checked, host)) problems.addIssue(issue)
    // A refusal always names a problem, also one that the reading by parts does not see
    if (problems.isEmpty() && !parsed.success)
        for (const issue of parsed.error.issues) problems.add(issue.path, explain(issue, raw))
    return refused()
}
