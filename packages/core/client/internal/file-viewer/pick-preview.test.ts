import type { PreviewProps, PreviewRegistryEntry } from '@tinycld/core/client/file-viewer/types'
import { pickPreview } from '@tinycld/core/client/internal/file-viewer/pick-preview'
import { expect, test } from 'vitest'

const viewer = (): PreviewRegistryEntry => ({ preview: (_props: PreviewProps) => null })

const card = viewer()
const [images, svg, text] = [viewer(), viewer(), viewer()]
const defaults = { 'image/*': images, 'image/svg+xml': svg, 'text/plain': text, '*': card }

test('a full type wins over its group, and the group over all types', () => {
    const pick = (mimeType: string) => pickPreview(mimeType, new Map(), defaults)
    expect(pick('image/svg+xml')).toBe(svg)
    expect(pick('image/png')).toBe(images)
    expect(pick('application/x-unknown')).toBe(card)
    expect(pick('')).toBe(card)
})

test('each entry of a package wins over each one of core, also a group over a full type', () => {
    const [png, anyText] = [viewer(), viewer()]
    const given = new Map([
        ['image/png', png],
        ['text/*', anyText],
    ])
    const pick = (mimeType: string) => pickPreview(mimeType, given, defaults)
    expect(pick('image/png')).toBe(png)
    expect(pick('image/jpeg')).toBe(images)
    expect(pick('text/plain')).toBe(anyText)
    expect(pick('application/pdf')).toBe(card)
})

test('a type with the name of a member of an object has no entry of its own', () => {
    expect(pickPreview('constructor', new Map(), defaults)).toBe(card)
})
