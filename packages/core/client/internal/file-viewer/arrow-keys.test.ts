// @vitest-environment happy-dom
import { areArrowsFree } from '@tinycld/core/client/internal/file-viewer/arrow-keys'
import { beforeEach, expect, it } from 'vitest'

beforeEach(() => {
    document.getSelection()?.removeAllRanges()
    document.body.innerHTML = '<button>Next</button><video tabindex="0"></video><p>Some text</p>'
})

const focus = (selector: string) => document.querySelector<HTMLElement>(selector)?.focus()

it('leaves the arrows to a video with the focus', () => {
    focus('button')
    expect(areArrowsFree()).toBe(true)
    focus('video')
    expect(areArrowsFree()).toBe(false)
})

it('leaves the arrows to a selection of text', () => {
    const text = document.querySelector('p')?.firstChild
    if (!text) throw new Error('no text')
    document.getSelection()?.setBaseAndExtent(text, 0, text, 4)
    expect(areArrowsFree()).toBe(false)
    document.getSelection()?.collapse(text, 0)
    expect(areArrowsFree()).toBe(true)
})
