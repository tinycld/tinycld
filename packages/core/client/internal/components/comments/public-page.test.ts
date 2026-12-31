// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
    CommentAuthorLine,
    WithPersonName,
} from '@tinycld/core/client/internal/components/comments/PersonName'
import { useCommentDraftStore } from '@tinycld/core/client/internal/lib/comments/draft-store'
import { CommentComposer, CommentMarkdown, CommentText } from '@tinycld/core/client/ui/comments'
import { afterEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../../tests/element'

// A visitor with no account has no `DataProvider`. No fixture package has such a page: the pin can set the mount of the
// public pages of a package (G33), and the app does not do it yet. So these are unit tests.

afterEach(() => {
    cleanup()
    useCommentDraftStore.setState(useCommentDraftStore.getInitialState())
})

const field = (name = 'New comment') => screen.getByLabelText<HTMLTextAreaElement>(name)
const send = () => screen.getByRole('button', { name: 'Comment' })

const ByName = () =>
    WithPersonName({ userId: 'ann', storedName: null, children: (name: string) => `by ${name}` })

test('a visitor sees the names that the comment has itself', () => {
    render(
        h(
            'div',
            { 'data-testid': 'page' },
            h(CommentAuthorLine, { userId: null, storedName: 'Vic\u202e Visitor' }),
            h(CommentText, { body: 'Hi [[@01JGFJJZ0000000000000000AA|Ann Lee]], thanks' }),
            h(CommentMarkdown, { body: '**Bye** [[@01JGFJJZ0000000000000000AA|Bo Li]]' }),
            h(ByName)
        )
    )
    const page = screen.getByTestId('page').textContent
    expect(page).toContain('Vic Visitor')
    expect(page).toContain('Hi @Ann Lee, thanks')
    expect(page).toContain('Bye @Bo Li')
    expect(page).toContain('by Someone')
})

test('a visitor writes a comment, and @ opens no list', async () => {
    const onSubmit = vi.fn(async () => {})
    render(h(CommentComposer, { draftKey: 'new:1', onSubmit }))
    fireEvent.focus(field())
    fireEvent.change(field(), { target: { value: 'Ask @an' } })
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.click(send())
    await waitFor(() => expect(field().value).toBe(''))
    expect(onSubmit).toHaveBeenCalledWith({ body: 'Ask @an', record: expect.anything() })
})

test('a field that gets another key shows and sends the text of that key', async () => {
    const onSubmit = vi.fn(async () => {})
    const composer = (draftKey: string) => h(CommentComposer, { draftKey, onSubmit })
    const { rerender } = render(composer('new:1'))
    fireEvent.change(field(), { target: { value: 'For the first' } })
    rerender(composer('new:2'))
    expect(field().value).toBe('')
    fireEvent.click(send())
    await screen.findByText('Write a comment first.')
    expect(onSubmit).not.toHaveBeenCalled()

    fireEvent.change(field(), { target: { value: 'For the second' } })
    fireEvent.click(send())
    await waitFor(() => expect(field().value).toBe(''))
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ body: 'For the second' })
    )
    rerender(composer('new:1'))
    expect(field().value).toBe('For the first')
})
