// @vitest-environment happy-dom

import { render, renderHook } from '@testing-library/react'
import { registerPreview, registerShareEditor } from '@tinycld/core/client/file-viewer/registry'
import type { PreviewProps, Previews } from '@tinycld/core/client/file-viewer/types'
import { usePreviews } from '@tinycld/core/client/file-viewer/use-previews'
import { GenericPreview } from '@tinycld/core/client/internal/file-viewer/previews/GenericPreview'
import { expect, test } from 'vitest'
import { h } from '../../../../tests/element'

// The registry is one for the file, so each test has types of its own. `pick-preview.test.ts` has the order of the types.
const viewer = () => (_props: PreviewProps) => null

function previews(): Previews {
    const { result } = renderHook(() => usePreviews())
    if (result.current === null) throw new Error('No package gives an entry, so there is no wait')
    return result.current
}

test('a type that no package gives has the card of core', () => {
    expect(previews().previewFor('application/x-nobody').preview).toBe(GenericPreview)
})

test('the last call for a type wins', () => {
    const second = viewer()
    registerPreview('text/x-last', { preview: viewer() })
    registerPreview('text/x-last', { preview: second })
    expect(previews().previewFor('text/x-last').preview).toBe(second)
})

test('the editors of shared documents are a list of their own', () => {
    const component = () => null
    registerShareEditor('application/x-shared', { component })
    expect(previews().shareEditorFor('application/x-shared')?.component).toBe(component)
    expect(previews().shareEditorFor('application/x-other')).toBeUndefined()
    expect(previews().previewFor('application/x-shared').preview).toBe(GenericPreview)
})

test('the card of a file with no type shows only its size', () => {
    const { preview } = previews().previewFor('')
    const textFor = (mimeType: string) => {
        const source = { fileId: 'f1', displayName: 'a', mimeType, size: 1024 }
        const { container, unmount } = render(h(preview, { source, onClose: () => {} }))
        const text = container.textContent
        unmount()
        return text
    }
    expect(textFor('')).toBe('a1.0 KBDownload')
    expect(textFor('text/x-y')).toBe('atext/x-y · 1.0 KBDownload')
})

test('capitals and parameters do not change the type', () => {
    const preview = viewer()
    const component = () => null
    registerPreview('Text/X-Case', { preview })
    registerShareEditor('Text/X-Case', { component })
    expect(previews().previewFor('TEXT/x-case; charset=utf-8').preview).toBe(preview)
    expect(previews().shareEditorFor('TEXT/x-case; charset=utf-8')?.component).toBe(component)
})
