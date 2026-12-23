import { makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, expect, test } from 'vitest'

// The emoji modules in the engine of the server, in a hook of a feature package. A server file of a package cannot
// import a file of core, so this also proves that `lib/emoji` is a place that it can import.

const SCHEMA = `
import { collection, defineSchema, text } from '@ferrobase/client/schema'
export default defineSchema({ reactions: collection({ fields: { emoji: text({ required: true }) } }) })
`

const HOOK = `
import { hooks, reject } from 'ferrobase:server'
import { normalizeEmoji } from '../../../lib/emoji/normalize'
hooks.before('widgets/reactions', 'create', ({ record }) => {
    const emoji = normalizeEmoji(record.emoji)
    if (emoji === null) reject({ emoji: 'Not an emoji' })
    record.emoji = emoji
})
`

// Written as code points: an editor can change the bytes of an emoji
const HEART = '\u2764'
const SELECTOR = '\ufe0f'
const JOINED_FIRE = '\u200d\u{1f525}'
const CASES = {
    joined: `${HEART}${JOINED_FIRE}`,
    canonical: `${HEART}${SELECTOR}${JOINED_FIRE}`,
    toned: `\u{1f575}\u{1f3fe}\u200d\u2642${SELECTOR}`,
    text: 'not an emoji',
}

const SEED = `
import { defineSeed } from '@ferrobase/client/seed'
export default defineSeed(async ctx => {
    for (const [name, emoji] of Object.entries(${JSON.stringify(CASES)})) {
        const id = ctx.id(name)
        const put = ctx.put('widgets/reactions', { id, emoji })
        const refused = await put.then(() => false, () => true)
        const [row] = await ctx.db.find('widgets/reactions', { where: { id: { _eq: id } }, limit: 1 })
        const points = [...(row?.emoji ?? '')].map(char => char.codePointAt(0).toString(16)).join('-')
        ctx.log.warn('widgets.seed', [name, refused ? 'refused' : points].join('='))
    }
})
`

let app: ScratchApp

beforeAll(() => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': HOOK, 'seed.ts': SEED })
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
})

afterAll(() => app.remove())

test('a hook of a package stores one form of an emoji, and refuses other text', () => {
    const log = app.seed('emoji')
    expect([...log.matchAll(/message="(\w+=\S+)"/g)].map(([, line]) => line)).toEqual([
        'joined=2764-fe0f-200d-1f525',
        'canonical=2764-fe0f-200d-1f525',
        'toned=1f575-1f3fe-200d-2642-fe0f',
        'text=refused',
    ])
})
