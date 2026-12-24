// @vitest-environment happy-dom
import { areArrowsFree } from '@tinycld/core/client/internal/file-viewer/arrow-keys'
import { beforeEach, expect, it } from 'vitest'

beforeEach(() => {
    document.getSelection()?.removeAllRanges()
    document.body.innerHTML =
        '<h1>The page</h1><div><button>Next</button><video tabindex="0"></video><p>Some text</p></div>'
})

const focus = (selector: string) => document.querySelector<HTMLElement>(selector)?.focus()
const areFree = () => areArrowsFree(document.querySelector('div'))

function textOf(selector: string): Node {
    const text = document.querySelector(selector)?.firstChild
    if (!text) throw new Error('no text')
    return text
}

it('leaves the arrows to a video with the focus', () => {
    focus('button')
    expect(areFree()).toBe(true)
    focus('video')
    expect(areFree()).toBe(false)
})

it('leaves the arrows to a selection of text in the viewer', () => {
    const text = textOf('p')
    document.getSelection()?.setBaseAndExtent(text, 0, text, 4)
    expect(areFree()).toBe(false)
    document.getSelection()?.collapse(text, 0)
    expect(areFree()).toBe(true)
})

it('takes the arrows when the selection is on the page behind the viewer', () => {
    const [behind, inside] = [textOf('h1'), textOf('p')]
    document.getSelection()?.setBaseAndExtent(behind, 0, behind, 3)
    expect(areFree()).toBe(true)
    document.getSelection()?.setBaseAndExtent(behind, 0, inside, 3)
    expect(areFree()).toBe(false)
})
