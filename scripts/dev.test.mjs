import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exitCodeOf } from './dev.mjs'

test('a stop that the user asked for is a success', () => {
    // A server that the signal killed has no exit code
    assert.equal(exitCodeOf(null, { wasStopped: true }), 0)
    assert.equal(exitCodeOf(130, { wasStopped: true }), 0)
})

test('a server that ends by itself gives its exit code, and 1 when a signal killed it', () => {
    assert.equal(exitCodeOf(0, { wasStopped: false }), 0)
    assert.equal(exitCodeOf(2, { wasStopped: false }), 2)
    assert.equal(exitCodeOf(null, { wasStopped: false }), 1)
})
