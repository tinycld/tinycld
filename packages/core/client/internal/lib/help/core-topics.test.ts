// The topics of core themselves. The build checks their front matter, their links and their images, and not these rules.
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { OUTSIDE_WORDS } from '../../../../../../scripts/outside-words.mjs'

const FOLDER = new URL('../../../../help/', import.meta.url)

const topics = readdirSync(FOLDER)
    .filter(file => file.endsWith('.md'))
    .map(file => ({ file, text: readFileSync(new URL(file, FOLDER), 'utf8') }))

it('finds the topics', () => {
    expect(topics.map(({ file }) => file)).toContain('getting-started.md')
})

describe.each(topics)('$file', ({ text }) => {
    it('links only to topics of core, because another package can be absent', () => {
        const packages = [...text.matchAll(/help:\/\/([^:)\s]+)/g)].map(match => match[1])
        expect(packages.filter(name => name !== 'core')).toEqual([])
    })

    it('names nothing outside this repo that serves more than one organization', () => {
        expect(text.replace(/openrouter/gi, '')).not.toMatch(OUTSIDE_WORDS)
    })
})
