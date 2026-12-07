import fs from 'node:fs'
import path from 'node:path'

/**
 * The notification types a package's Go server sends, read from its source:
 * the `Type` of every `notify.NotifyParams{…}` literal, in every non-test `.go`
 * file of the server directory and its subdirectories. A quoted type is taken
 * as is; an identifier is resolved through every string assigned to it (a
 * `name = "…"` constant, or a variable such as `typ := "a"` / `title, typ =
 * "x", "b"`), so each branch's type is found. A package test compares the
 * result with the manifest's `notificationTypes`, so a type the server sends
 * always has a switch in Settings → Notifications (a type without one cannot
 * be turned off).
 *
 * Node only, for tests. Returns the types found and the identifiers it could
 * not resolve to any string (a function parameter, say); the calling test
 * fails on those instead of missing a type silently.
 */
export function serverNotificationTypes(serverDir: string): {
    types: Set<string>
    unresolved: Set<string>
} {
    const all = goSources(serverDir).join('\n')
    const assigned = stringAssignments(all)

    const types = new Set<string>()
    const unresolved = new Set<string>()
    for (const body of notifyParamsBodies(all)) {
        const field = /\bType:\s*([^,}\n]+)/.exec(body)
        if (!field) continue
        const expr = field[1].trim()
        const quoted = /^"([^"]+)"$/.exec(expr)
        if (quoted) {
            types.add(quoted[1])
            continue
        }
        const values = assigned.get(expr)
        if (values) for (const v of values) types.add(v)
        else unresolved.add(expr)
    }
    return { types, unresolved }
}

function goSources(dir: string): string[] {
    const out: string[] = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name === 'testdata') continue
            out.push(...goSources(full))
        } else if (entry.name.endsWith('.go') && !entry.name.endsWith('_test.go')) {
            out.push(fs.readFileSync(full, 'utf8'))
        }
    }
    return out
}

// The text between the braces of each `NotifyParams{…}` literal, braces
// balanced, so a one-line literal and a nested one are read whole.
function notifyParamsBodies(source: string): string[] {
    const bodies: string[] = []
    const opener = /NotifyParams\{/g
    for (let m = opener.exec(source); m; m = opener.exec(source)) {
        let depth = 1
        let i = m.index + m[0].length
        let inString = false
        for (; i < source.length && depth > 0; i++) {
            const ch = source[i]
            if (inString) {
                if (ch === '\\') i++
                else if (ch === '"') inString = false
            } else if (ch === '"') inString = true
            else if (ch === '{') depth++
            else if (ch === '}') depth--
        }
        bodies.push(source.slice(m.index + m[0].length, i - 1))
    }
    return bodies
}

// Every quoted string assigned to each name, by `=` or `:=`, one name or a
// list of names (`a, b := "x", "y"`).
function stringAssignments(source: string): Map<string, Set<string>> {
    const assigned = new Map<string, Set<string>>()
    const line = /^\s*(?:const\s+|var\s+)?([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*:?=\s*(.+)$/gm
    for (const m of source.matchAll(line)) {
        const names = m[1].split(',').map(n => n.trim())
        const values = splitTopLevel(m[2])
        names.forEach((name, i) => {
            const quoted = /^"([^"\\]*)"$/.exec(values[i]?.trim() ?? '')
            if (!quoted) return
            const set = assigned.get(name) ?? new Set<string>()
            set.add(quoted[1])
            assigned.set(name, set)
        })
    }
    return assigned
}

// Splits a right-hand side on its top-level commas (not inside strings or
// brackets).
function splitTopLevel(rhs: string): string[] {
    const parts: string[] = []
    let depth = 0
    let inString = false
    let start = 0
    for (let i = 0; i < rhs.length; i++) {
        const ch = rhs[i]
        if (inString) {
            if (ch === '\\') i++
            else if (ch === '"') inString = false
        } else if (ch === '"') inString = true
        else if ('([{'.includes(ch)) depth++
        else if (')]}'.includes(ch)) depth--
        else if (ch === ',' && depth === 0) {
            parts.push(rhs.slice(start, i))
            start = i + 1
        }
    }
    parts.push(rhs.slice(start))
    return parts
}
