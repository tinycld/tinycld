// @vitest-environment happy-dom
import { downloadFile, downloadFromUrl } from '@tinycld/core/client/file-viewer/download'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { saveFile } from '@tinycld/core/client/lib/save-file'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// The browser does the download, so these see only the link that it gets

let pressed: HTMLAnchorElement[]
let notices: ErrorNotice[]
let stopNotices: () => void

beforeEach(() => {
    pressed = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement
    ) {
        pressed.push(this)
    })
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})

afterEach(() => {
    stopNotices()
    vi.useRealTimers()
    vi.restoreAllMocks()
})

const bytes = new Uint8Array([1, 2, 3])

test.each([
    ['../a'],
    ['../x.pdf'],
    ['a/b.pdf'],
    ['.'],
    ['..'],
    ['a\\b.pdf'],
    [' '],
    [''],
])('saveFile refuses the name %j', async fileName => {
    const saving = saveFile({ bytes, fileName, mimeType: 'application/pdf' })
    await expect(saving).rejects.toThrow('Unsafe file name')
    expect(pressed).toEqual([])
})

test.each([
    [`${'a'.repeat(300)}.pdf`, `${'a'.repeat(251)}.pdf`],
    [' Report.pdf ', 'Report.pdf'],
    ['Report\u200f', 'Report.pdf'],
    ['Smith.Jones', 'Smith.Jones.pdf'],
])('saveFile cleans the name %j', async (fileName, name) => {
    await saveFile({ bytes, fileName, mimeType: 'application/pdf' })
    expect(pressed.map(link => link.download)).toEqual([name])
})

test('saveFile gives the bytes to the browser, and frees them later', async () => {
    vi.useFakeTimers()
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const create = vi.spyOn(URL, 'createObjectURL')
    await saveFile({ bytes, fileName: 'Report', mimeType: 'application/pdf' })
    const [link] = pressed
    expect(link.download).toBe('Report.pdf')
    expect(link.href).toBe(create.mock.results[0].value)
    const blob = create.mock.calls[0][0] as Blob
    expect([blob.type, blob.size]).toEqual(['application/pdf', 3])
    // Safari reads them after the press
    vi.advanceTimersByTime(1000)
    expect(revoke).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(revoke).toHaveBeenCalledWith(link.href)
})

test('a download gives the address to the browser with a safe name', async () => {
    const url = 'https://x.test/api/files/1?exp=2&sig=3'
    await downloadFromUrl(url, '../Q1/Q2', 'application/pdf')
    const file = { fileId: '', displayName: 'a.png', mimeType: 'image/png', size: 1 }
    await downloadFile({ ...file, url })
    expect(pressed.map(link => [link.href, link.download])).toEqual([
        [url, '.._Q1_Q2.pdf'],
        [url, 'a.png'],
    ])
    expect(notices).toEqual([])
})

test('with no user, a stored file gives one message', async () => {
    await downloadFile({ fileId: 'f1', displayName: 'a.png', mimeType: 'image/png', size: 1 })
    expect(pressed).toEqual([])
    expect(notices).toMatchObject([{ body: 'Sign in to download this file.' }])
})
