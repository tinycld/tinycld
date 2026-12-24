import {
    getPreviewEntry,
    getShareEditor,
    registerPreview,
    registerShareEditor,
} from '@tinycld/core/client/file-viewer/registry'
import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { GenericPreview } from '@tinycld/core/client/internal/file-viewer/previews/GenericPreview'
import { expect, test } from 'vitest'

// The registry is one for the file, so each test has types of its own. `pick-preview.test.ts` has the order of the types.
const viewer = () => (_props: PreviewProps) => null

test('a type that no package gives has the card of core', () => {
    expect(getPreviewEntry('application/x-nobody').preview).toBe(GenericPreview)
})

test('the last package that gives a type wins', () => {
    const second = viewer()
    registerPreview('text/x-last', { preview: viewer() })
    registerPreview('text/x-last', { preview: second })
    expect(getPreviewEntry('text/x-last').preview).toBe(second)
})

test('the editors of shared documents are a list of their own', () => {
    const component = () => null
    registerShareEditor('text/x-shared', { component })
    expect(getShareEditor('text/x-shared')?.component).toBe(component)
    expect(getShareEditor('text/x-other')).toBeUndefined()
    expect(getPreviewEntry('text/x-shared').preview).toBe(GenericPreview)
})
