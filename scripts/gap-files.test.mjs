import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gapOf, isGapShown, tableOf } from './gap-files.mjs'

const SECTIONS = ['Need', 'Generic?', 'Waiting lanes', 'Brief', 'State']
const BODY = SECTIONS.map(name => `## ${name}\n\nA | pipe\n`).join('\n')

const file = (head = {}, body = BODY) => {
    const front = {
        id: 'G1',
        title: 'A: b',
        lane: 'base',
        switch: 'yes',
        state: 'fixed',
        fix: '6bc2edb69',
        ...head,
    }
    const lines = Object.entries(front).map(([key, value]) => `${key}: ${value}`.trimEnd())
    return `---\n${lines.join('\n')}\n---\n\n${body}`
}
const problemsOf = (head, body) => gapOf('G1.md', file(head, body)).problems

test('a right file has no problem', () => {
    const { gap, problems } = gapOf('G1.md', file())
    assert.deepEqual(problems, [])
    assert.deepEqual([gap.id, gap.title, gap.switch, gap.fix], ['G1', 'A: b', 'yes', '6bc2edb69'])
    assert.deepEqual(problemsOf({ state: 'open', fix: '', switch: 'unset' }), [])
})

test('the id is the name of the file', () => {
    assert.match(problemsOf({ id: 'G2' })[0], /id/)
    assert.match(gapOf('g1.md', file()).problems[0], /name/)
})

test('each field of the front matter is checked', () => {
    for (const head of [
        { title: '' },
        { lane: '' },
        { lane: 'Drive' },
        { lane: '1h' },
        { switch: 'maybe' },
        { state: 'merged' },
        { fix: 'soon' },
        { state: 'open' },
        { owner: 'me' },
    ]) {
        assert.equal(problemsOf(head).length, 1, JSON.stringify(head))
    }
    assert.match(gapOf('G1.md', 'no front matter').problems[0], /front matter/)
    const twice = file().replace('state: fixed', 'state: open\nstate: fixed')
    assert.match(gapOf('G1.md', twice).problems[0], /two times/)
    for (const name of SECTIONS) {
        const body = BODY.replace(`## ${name}\n`, `### ${name}\n`)
        assert.deepEqual(problemsOf({}, body).length, 1, name)
    }
})

test('the table shows the rows that the filters permit, by number', () => {
    const gaps = ['G10', 'G2'].map(
        (id, index) => gapOf(`${id}.md`, file({ id, lane: ['drive', 'base'][index] })).gap
    )
    assert.deepEqual(
        tableOf(gaps)
            .split('\n')
            .slice(2)
            .map(line => line.split('|')[1].trim()),
        ['G2', 'G10']
    )
    const [drive] = gaps
    assert.equal(isGapShown(drive, { lane: 'drive', switch: 'yes' }), true)
    assert.equal(isGapShown(drive, { lane: 'base' }), false)
    assert.equal(isGapShown(drive, { open: true }), false)
})
