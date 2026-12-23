import {
    CORE_KINDS,
    type NotificationKind,
    SHARED_TYPE,
} from '@tinycld/core/server/internal/notify/kinds'

// With no `_` in a name, a type starts with the prefix of one package only
const PACKAGE_NAME = /^[a-z0-9-]+$/

const ACCESSES: readonly NotificationKind['access'][] = ['self', 'administrators', 'record']

const coreTypes = new Set(CORE_KINDS.map(({ type }) => type))

function kindProblems(pkg: string, kind: NotificationKind): string[] {
    const { type, access } = kind
    const problems: string[] = []
    if (kind.package !== pkg) {
        problems.push(`the kind '${type}' is of the package '${kind.package}'`)
    }
    const prefix = `${pkg}_`
    if (type === SHARED_TYPE) {
        // Without a record, nobody checks that the reader can read the comment
        if (access !== 'record') problems.push(`the type '${type}' needs the access 'record'`)
    } else if (coreTypes.has(type)) {
        problems.push(`'${type}' is a type of core`)
    } else if (!type.startsWith(prefix) || type === prefix) {
        problems.push(`the type '${type}' is not '${prefix}<name>'`)
    }
    if (!ACCESSES.includes(access)) {
        problems.push(`the kind '${type}' has the unknown access '${access}'`)
    }
    if (access === 'record' && typeof kind.canRead !== 'function') {
        problems.push(`the kind '${type}' has no canRead`)
    }
    return problems
}

/** What is wrong with the kinds of a feature package. */
export function entryProblems(pkg: string, kinds: readonly NotificationKind[]): string[] {
    const problems = PACKAGE_NAME.test(pkg) ? [] : [`'${pkg}' is no package name ([a-z0-9-])`]
    const seen = new Set<string>()
    for (const kind of kinds) {
        if (seen.has(kind.type)) problems.push(`two kinds have the type '${kind.type}'`)
        seen.add(kind.type)
        problems.push(...kindProblems(pkg, kind))
    }
    return problems.map(problem => `${pkg}: ${problem}`)
}
