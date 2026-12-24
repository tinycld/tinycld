import { surfaceDocument } from '@tinycld/core/client/internal/file-viewer/surface-document'
import { surfaceShell } from '@tinycld/core/client/internal/file-viewer/surface-shell'
import { expect, it } from 'vitest'

const origin = 'https://app.test'

function shellOf(html: string, title?: string) {
    const { page, key } = surfaceDocument({ html, css: '', origin })
    return { page, key, shell: surfaceShell({ page, key, origin, title }) }
}
const attributeOf = (shell: string, name: string) =>
    new RegExp(` ${name}="([^"]*)"`).exec(shell)?.[1] ?? ''
/** As a parser reads an attribute. */
const read = (text: string) =>
    text
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"')
        .replaceAll('&amp;', '&')
const policyOf = (shell: string) => /Security-Policy" content="([^"]*)"/.exec(shell)?.[1] ?? ''

it.each([
    ['a quote', '"><script>1</script>'],
    ['an escaped quote', '&quot;>&amp;quot;&#34;>'],
    ['the end of the frame', '</iframe></body></html>'],
    ['an open comment', '<!-- <textarea>'],
    ['a NUL', 'a\0"\0>'],
    ['a lone surrogate', '\ud83d">\udc00">'],
])('keeps the document in the attribute of the frame, with %s', (_name, html) => {
    const { page, shell } = shellOf(html)
    const attribute = attributeOf(shell, 'srcdoc')
    expect(attribute).not.toMatch(/[<>"]/)
    expect(read(attribute)).toBe(page)
    // With no document in it, the shell is the same for each one
    const rest = shell.replace(attribute, '')
    expect(rest.match(/<iframe/g)).toHaveLength(1)
    expect(rest).toMatch(/ srcdoc=""><\/iframe><\/body><\/html>$/)
})

it('has the name of the document, and none of its text is a tag', () => {
    expect(attributeOf(shellOf('', '"><b>A & b').shell, 'title')).toBe(
        '&quot;&gt;&lt;b&gt;A &amp; b'
    )
    expect(attributeOf(shellOf('').shell, 'title')).toBe('Document')
})

it('permits scripts in the frame and nothing else', () => {
    // With `allow-same-origin` too, a script of the frame could remove the sandbox
    expect(attributeOf(shellOf('').shell, 'sandbox')).toBe('allow-scripts')
})

it('permits no address in a frame, and what the document needs, because the frame gets this policy too', () => {
    const { page, key, shell } = shellOf('')
    const parts = policyOf(shell).split('; ')
    expect(parts).toContain("frame-src 'none'")
    const [, relay] = /<script nonce="([0-9a-f]{32})">/.exec(shell) ?? []
    expect(relay).not.toBe(key)
    expect(parts).toContain(`script-src 'nonce-${key}' 'nonce-${relay}'`)
    const isScript = (part: string) => part.startsWith('script-src')
    const ofDocument = policyOf(page).split('; ')
    expect(parts.filter(part => !isScript(part) && !part.startsWith('frame-src'))).toEqual(
        ofDocument.filter(part => !isScript(part))
    )
})

it('has its policy before its script and its frame', () => {
    const { shell } = shellOf('<p>x</p>')
    const found = ['charset', 'Content-Security-Policy', '<script ', '<iframe '].map(text =>
        shell.indexOf(text)
    )
    expect(found).not.toContain(-1)
    expect(found).toEqual(found.toSorted((a, b) => a - b))
})
