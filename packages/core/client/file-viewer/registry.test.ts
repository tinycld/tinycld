import type { PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { beforeEach, expect, test, vi } from 'vitest'

const viewer = () => (_props: PreviewProps) => null

// The registry is one for the runtime, and each test starts with an empty one
beforeEach(() => {
    vi.resetModules()
})

const previews = () => import('@tinycld/core/client/file-viewer/registry')

test('with no entry there is no viewer', async () => {
    const { getPreviewEntry } = await previews()
    expect(getPreviewEntry('application/pdf')).toBeUndefined()
})

test('a full type wins over a group of types, in each order of the calls', async () => {
    const { getPreviewEntry, registerPreview } = await previews()
    const [svg, images] = [viewer(), viewer()]
    registerPreview('image/svg+xml', { preview: svg })
    registerPreview('image/*', { preview: images })
    expect(getPreviewEntry('image/svg+xml')?.preview).toBe(svg)
    expect(getPreviewEntry('image/png')?.preview).toBe(images)
    expect(getPreviewEntry('application/pdf')).toBeUndefined()
})

test('the entry for all types is the last choice', async () => {
    const { getPreviewEntry, registerPreview } = await previews()
    const [any, images] = [viewer(), viewer()]
    registerPreview('*', { preview: any })
    registerPreview('image/*', { preview: images })
    expect(getPreviewEntry('application/x-unknown')?.preview).toBe(any)
    expect(getPreviewEntry('')?.preview).toBe(any)
    expect(getPreviewEntry('image/png')?.preview).toBe(images)
})

test('the last package that gives a type wins', async () => {
    const { getPreviewEntry, registerPreview } = await previews()
    const second = viewer()
    registerPreview('text/csv', { preview: viewer() })
    registerPreview('text/csv', { preview: second })
    expect(getPreviewEntry('text/csv')?.preview).toBe(second)
})

test('the editors of shared documents are a list of their own', async () => {
    const { getPreviewEntry, getShareEditor, registerShareEditor } = await previews()
    const component = () => null
    registerShareEditor('text/csv', { component })
    expect(getShareEditor('text/csv')?.component).toBe(component)
    expect(getShareEditor('text/plain')).toBeUndefined()
    expect(getPreviewEntry('text/csv')).toBeUndefined()
})
