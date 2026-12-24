// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { PdfPreview } from '@tinycld/core/client/internal/file-viewer/previews/PdfPreview'
// Here, so that the first load of the module is before the test and not in it
import '@tinycld/core/client/internal/file-viewer/PdfPages'
import { type ReactNode, useEffect, useRef } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../../tests/element'

interface DocumentProps {
    loading: ReactNode
    onPassword: (answer: (password: string) => void, reason: number) => void
}

// The library draws on a canvas, which happy-dom does not have. This one only asks for a password.
vi.mock('react-pdf', () => ({
    pdfjs: { GlobalWorkerOptions: {} },
    PasswordResponses: { NEED_PASSWORD: 1, INCORRECT_PASSWORD: 2 },
    Page: () => null,
    Document: ({ loading, onPassword }: DocumentProps) => {
        // One time, with the function of the first render, as the library does
        const ask = useRef(onPassword)
        useEffect(() => ask.current(() => {}, 1), [])
        return loading
    },
}))

// It adds a link, and happy-dom asks a server for the file
vi.mock('@tinycld/core/client/lib/use-web-styles', async importOriginal => ({
    ...(await importOriginal<object>()),
    useWebStylesheet: () => {},
}))

afterEach(cleanup)

it('puts the focus on "Try again" after a cancel of the password', async () => {
    const source = {
        fileId: '',
        displayName: 'locked.pdf',
        mimeType: 'application/pdf',
        size: 1,
        url: 'https://files.test/locked',
    }
    render(h(PdfPreview, { source, onClose: () => {} }))
    fireEvent.click(await screen.findByText('Cancel'))
    expect(screen.getByRole('alert').textContent).toBe('This PDF needs a password.')
    expect(document.activeElement?.textContent).toBe('Try again')
})
