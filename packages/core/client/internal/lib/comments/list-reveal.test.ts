import { createListOffset } from '@tinycld/core/client/internal/lib/comments/list-reveal'
import { expect, test } from 'vitest'

test.each([
    ['another chip', ['resolved']],
    ['a load, an error or an empty chip', [null, 'open']],
])('a list after %s starts at 0', (_name, then) => {
    const offset = createListOffset()
    offset.show('open')
    offset.note(2000)
    // The same list, which draws again
    offset.show('open')
    expect(offset.get()).toBe(2000)
    for (const list of then) offset.show(list)
    expect(offset.get()).toBe(0)
})
