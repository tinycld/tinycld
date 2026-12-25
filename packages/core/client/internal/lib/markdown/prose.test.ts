import { proseText } from '@tinycld/core/client/internal/lib/markdown/prose'
import { createElement } from 'react'
import { expect, it } from 'vitest'

it('writes the names of the keys, and not in code', () => {
    expect(proseText('Press ⌘⇧S, not `⌘S`', true)).toBe('Press Ctrl+Shift+S, not `⌘S`')
    expect(proseText('Hold ⌥ and drag', true)).toBe('Hold Alt and drag')
})

it('keeps the glyphs on an Apple computer, and in a text of a user', () => {
    expect(proseText('Press ⌘S', false)).toBe('Press ⌘S')
})

it('shows the character of a reference that the editor writes', () => {
    expect(proseText('&#116;ext &lt;b&gt; &quot;&amp;amp;&nbsp;&#9;', false)).toBe(
        'text <b> "&amp;\u00A0\t'
    )
    expect(proseText('&copy; &#x27; &none; a & b', false)).toBe("© ' &none; a & b")
})

it('keeps text that is already drawn', () => {
    const children = [createElement('b', { key: 'b' }, '⌘S')]
    expect(proseText(children, true)).toBe(children)
})
