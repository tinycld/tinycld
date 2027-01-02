// The files of the gaps: one for each gap, `docs/v1/gaps/G<number>.md`. "Gap files" in FERROBASE-GAPS.md has the format.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const GAP_DIR = 'docs/v1/gaps'

const FIELDS = ['id', 'title', 'lane', 'switch', 'state', 'fix']
const SWITCH = ['yes', 'no', 'unset']
const STATES = ['open', 'fixed', 'closed']
const SECTIONS = ['Need', 'Generic?', 'Waiting lanes', 'Brief', 'State']
// A base lane, or a word such as `base` or the slug of a feature
const LANE = /^(1[a-g]|[a-z]+(-[a-z]+)*)$/

/** The gap of one file, and what is wrong in it. */
export function gapOf(name, text) {
    const problems = []
    const add = problem => problems.push(`${GAP_DIR}/${name}: ${problem}`)
    const [, front, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text) ?? []
    if (front === undefined) {
        add('it has no front matter')
        return { problems }
    }
    const fields = front.split('\n').map(line => {
        const at = line.indexOf(':')
        return [line.slice(0, at), line.slice(at + 1).trim()]
    })
    const gap = Object.fromEntries(fields)
    // A merge can leave the two lines
    if (fields.length !== Object.keys(gap).length) add('a field is there two times')
    const id = /^(G\d{1,3})\.md$/.exec(name)?.[1]
    if (id === undefined) add('its name is not G<number>.md')
    else if (gap.id !== id) add(`its id is not ${id}`)
    for (const key of Object.keys(gap)) {
        if (!FIELDS.includes(key)) add(`the field "${key}" is not known`)
    }
    if (!gap.title) add('it has no title')
    if (!LANE.test(gap.lane ?? '')) add('lane is a lane of "Gap files" in FERROBASE-GAPS.md')
    if (!SWITCH.includes(gap.switch)) add(`switch is one of: ${SWITCH.join(', ')}`)
    if (!STATES.includes(gap.state)) add(`state is one of: ${STATES.join(', ')}`)
    if (gap.fix && !/^[0-9a-f]{7,40}$/.test(gap.fix)) add('fix is a commit of Ferrobase, or empty')
    else if (gap.fix && gap.state === 'open') add('an open gap has no fix')
    const lines = body.split('\n')
    for (const name of SECTIONS) {
        if (!lines.includes(`## ${name}`)) add(`it has no section "## ${name}"`)
    }
    return { gap: { ...gap, body }, problems }
}

export const readGaps = appDir =>
    readdirSync(join(appDir, GAP_DIR))
        // Not `.DS_Store` of macOS
        .filter(name => !name.startsWith('.'))
        .map(name => gapOf(name, readFileSync(join(appDir, GAP_DIR, name), 'utf8')))

export const isGapShown = (gap, { open, lane, switch: isSwitch }) =>
    (!open || gap.state === 'open') &&
    (lane === undefined || gap.lane === lane) &&
    (isSwitch === undefined || gap.switch === isSwitch)

const numberOf = ({ id }) => Number(id.slice(1))

export function tableOf(gaps) {
    const rows = [...gaps]
        .sort((a, b) => numberOf(a) - numberOf(b))
        .map(gap => [gap.id, gap.lane, gap.switch, gap.state, gap.fix, gap.title])
    const lines = [
        ['ID', 'Lane', 'Switch', 'State', 'Fix', 'Title'],
        ['---', '---', '---', '---', '---', '---'],
        ...rows,
    ]
    return lines.map(cells => `| ${cells.join(' | ')} |`).join('\n')
}
