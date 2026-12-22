import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { nodeProblem } from './node-version.mjs'

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')

test('refuses a Node before 26', () => {
    for (const version of ['18.20.8', '22.23.1', '24.11.1', '25.9.0']) {
        assert.equal(nodeProblem(version), 'Node 26 is necessary. Run `nvm use 26`.')
    }
    for (const version of ['26.0.0', '26.14.0', '100.0.0']) {
        assert.equal(nodeProblem(version), undefined)
    }
})

test('the version files of the two version managers agree, and pass the check', () => {
    assert.equal(read('.nvmrc'), read('.node-version'))
    assert.equal(nodeProblem(read('.nvmrc').trim()), undefined)
})

// A later import is too late: the code before it can already need the new Node
test('each command imports the check first', () => {
    for (const name of ['lane', 'get-ferrobase', 'check', 'e2e', 'native-debug']) {
        const first = read(`scripts/${name}.mjs`).match(/^import .*$/m)[0]
        assert.equal(first, "import './node-version.mjs'", name)
    }
})
