// @vitest-environment happy-dom
import type { DroppedFiles } from '@tinycld/core/client/internal/lib/file-drop/dropped-files'
import {
    addDropEditor,
    addDropTarget,
} from '@tinycld/core/client/internal/lib/file-drop/file-drop-controller'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { afterEach, describe, expect, it } from 'vitest'

const undo: (() => void)[] = []

afterEach(() => {
    for (const step of undo.splice(0)) step()
    document.body.replaceChildren()
    useToastStore.setState({ toasts: [] })
})

function partOf(parent: Element, id: string): HTMLElement {
    const element = document.createElement('div')
    element.id = id
    parent.append(element)
    return element
}

function dropTarget(element: HTMLElement, isEnabled = true) {
    const target = {
        isEnabled,
        isDragging: false,
        /** Each change of `isDragging`. */
        changes: [] as boolean[],
        dropped: [] as DroppedFiles[],
        remove: () => {},
    }
    target.remove = addDropTarget(element, {
        isEnabled: () => target.isEnabled,
        onDragging: isDragging => {
            target.isDragging = isDragging
            target.changes.push(isDragging)
        },
        onDrop: dropped => target.dropped.push(dropped),
    })
    undo.push(target.remove)
    return target
}

interface DragItem {
    kind: string
    file: File | null
    isDirectory: boolean
}

const fileItem = (name: string): DragItem => ({
    kind: 'file',
    file: new File(['x'], name),
    isDirectory: false,
})
// A browser gives a `File` for a folder too, and nothing can read it
const folderItem = (name: string): DragItem => ({ ...fileItem(name), isDirectory: true })
const textItem: DragItem = { kind: 'string', file: null, isDirectory: false }

/** A drag, with the events of a browser: it enters the new element before it leaves the old one. */
function dragOf(items: DragItem[], types = ['Files']) {
    const dataTransfer = {
        types,
        dropEffect: 'none',
        items: items.map(({ kind, file, isDirectory }) => ({
            kind,
            getAsFile: () => file,
            webkitGetAsEntry: () => ({ isDirectory }),
        })),
    }
    let over: Element | null = null
    const send = (type: string, element: Element) => {
        const event = new Event(type, { bubbles: true, cancelable: true })
        Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
        element.dispatchEvent(event)
        return event.defaultPrevented
    }
    const leaveTo = (next: Element | null) => {
        const last = over
        over = next
        if (next) send('dragenter', next)
        if (last) send('dragleave', last)
    }
    return {
        /** Moves the pointer. Tells if the page takes the drag, and what the pointer shows. */
        moveTo(element: Element) {
            if (element !== over) leaveTo(element)
            dataTransfer.dropEffect = 'move'
            return { isTaken: send('dragover', element), effect: dataTransfer.dropEffect }
        },
        /** The pointer leaves the window, or the user presses Escape: the events are the same. */
        end: () => leaveTo(null),
        drop() {
            if (!over) throw new Error('The pointer is outside the page')
            const isTaken = send('drop', over)
            over = null
            return isTaken
        },
    }
}

const namesOf = (target: ReturnType<typeof dropTarget>) =>
    target.dropped.map(({ files }) => files.map(({ name }) => name))

describe('a drag of files', () => {
    it('shows on the target, and a drop gives the files', () => {
        const zone = partOf(document.body, 'zone')
        const target = dropTarget(zone)
        const drag = dragOf([fileItem('a.txt'), fileItem('b.txt')])
        expect(drag.moveTo(zone)).toEqual({ isTaken: true, effect: 'copy' })
        expect(target.isDragging).toBe(true)
        expect(drag.drop()).toBe(true)
        expect(target.isDragging).toBe(false)
        expect(namesOf(target)).toEqual([['a.txt', 'b.txt']])
    })

    it('gives the same file again in a second drop', () => {
        const zone = partOf(document.body, 'zone')
        const target = dropTarget(zone)
        const item = fileItem('a.txt')
        for (const drag of [dragOf([item]), dragOf([item])]) {
            drag.moveTo(zone)
            drag.drop()
        }
        expect(namesOf(target)).toEqual([['a.txt'], ['a.txt']])
        expect(target.changes).toEqual([true, false, true, false])
    })

    it('stays on the target while the pointer goes over its parts', () => {
        const zone = partOf(document.body, 'zone')
        const [first, second] = [partOf(zone, 'first'), partOf(zone, 'second')]
        const target = dropTarget(zone)
        const drag = dragOf([fileItem('a.txt')])
        for (const element of [zone, first, second, zone]) drag.moveTo(element)
        expect(target.changes).toEqual([true])
    })

    it('goes away when the pointer leaves the target', () => {
        const zone = partOf(document.body, 'zone')
        const target = dropTarget(zone)
        const drag = dragOf([fileItem('a.txt')])
        drag.moveTo(partOf(zone, 'part'))
        drag.moveTo(partOf(document.body, 'beside'))
        expect(target.isDragging).toBe(false)
    })

    it('goes away when the drag leaves the window or ends, and can come back', () => {
        const zone = partOf(document.body, 'zone')
        const part = partOf(zone, 'part')
        const target = dropTarget(zone)
        const drag = dragOf([fileItem('a.txt')])
        drag.moveTo(zone)
        drag.moveTo(part)
        drag.end()
        expect(target.isDragging).toBe(false)
        drag.moveTo(part)
        expect(target.isDragging).toBe(true)
    })

    it('goes away when it ends over a part that is no longer in the page', () => {
        const zone = partOf(document.body, 'zone')
        const part = partOf(zone, 'part')
        const target = dropTarget(zone)
        const drag = dragOf([fileItem('a.txt')])
        drag.moveTo(part)
        part.remove()
        drag.end()
        // The page gets no event of the end. A pointer that moves holds no drag.
        window.dispatchEvent(new Event('pointermove'))
        expect(target.isDragging).toBe(false)
    })

    it('goes away when the target came during the drag', () => {
        const zone = partOf(document.body, 'zone')
        const drag = dragOf([fileItem('a.txt')])
        drag.moveTo(zone)
        const target = dropTarget(zone)
        drag.moveTo(zone)
        expect(target.isDragging).toBe(true)
        drag.end()
        expect(target.isDragging).toBe(false)
    })

    it('is refused outside each target, so that the browser does not open the file', () => {
        const target = dropTarget(partOf(document.body, 'zone'))
        const drag = dragOf([fileItem('a.txt')])
        expect(drag.moveTo(document.body)).toEqual({ isTaken: true, effect: 'none' })
        expect(drag.drop()).toBe(true)
        expect(target.changes).toEqual([])
        expect(target.dropped).toEqual([])
    })

    it('is left to the browser when the last target is gone', () => {
        const [first, second] = ['first', 'second'].map(id => dropTarget(partOf(document.body, id)))
        const drag = dragOf([fileItem('a.txt')])
        first.remove()
        expect(drag.moveTo(document.body).isTaken).toBe(true)
        second.remove()
        expect(drag.moveTo(document.body)).toEqual({ isTaken: false, effect: 'move' })
        expect(drag.drop()).toBe(false)
    })

    it('goes to the new target of an element whose old one is removed', () => {
        const zone = partOf(document.body, 'zone')
        const old = dropTarget(zone)
        const drag = dragOf([fileItem('a.txt')])
        drag.moveTo(zone)
        old.remove()
        expect(old.isDragging).toBe(false)
        const target = dropTarget(zone)
        drag.moveTo(zone)
        expect(target.isDragging).toBe(true)
        drag.drop()
        expect(old.dropped).toEqual([])
        expect(namesOf(target)).toEqual([['a.txt']])
    })
})

for (const [kind, types] of [
    ['a text', ['text/plain']],
    ['a link', ['text/uri-list', 'text/html', 'text/plain']],
] as const) {
    it(`leaves a drag of ${kind} alone`, () => {
        const zone = partOf(document.body, 'zone')
        const target = dropTarget(zone)
        const drag = dragOf([textItem], [...types])
        expect(drag.moveTo(zone)).toEqual({ isTaken: false, effect: 'move' })
        expect(drag.drop()).toBe(false)
        expect(target.changes).toEqual([])
        expect(target.dropped).toEqual([])
    })
}

describe('a disabled target', () => {
    it('takes the drag, so that the browser does not open the file, and gives no files', () => {
        const zone = partOf(document.body, 'zone')
        const target = dropTarget(zone, false)
        const drag = dragOf([fileItem('a.txt')])
        expect(drag.moveTo(zone)).toEqual({ isTaken: true, effect: 'none' })
        expect(drag.drop()).toBe(true)
        expect(target.changes).toEqual([])
        expect(target.dropped).toEqual([])
    })

    it('hides the drag when it becomes disabled during the drag', () => {
        const zone = partOf(document.body, 'zone')
        const target = dropTarget(zone)
        const drag = dragOf([fileItem('a.txt')])
        drag.moveTo(zone)
        target.isEnabled = false
        expect(drag.moveTo(zone).effect).toBe('none')
        expect(target.isDragging).toBe(false)
    })

    it('does not give the drag to the target around it', () => {
        const outer = partOf(document.body, 'outer')
        const inner = partOf(outer, 'inner')
        const around = dropTarget(outer)
        dropTarget(inner, false)
        const drag = dragOf([fileItem('a.txt')])
        expect(drag.moveTo(inner).effect).toBe('none')
        drag.drop()
        expect(around.changes).toEqual([])
        expect(around.dropped).toEqual([])
    })
})

describe('an inner part that takes the drag', () => {
    /** `node` is where its handler runs: on the part, as in an editor, or on the document, as with React. */
    function takingPart(zone: Element, node: 'part' | 'document') {
        const part = partOf(zone, 'editor')
        const take = (event: Event) => {
            if (event.composedPath().includes(part)) event.preventDefault()
        }
        const owner = node === 'part' ? part : document
        for (const type of ['dragenter', 'dragover', 'drop']) {
            owner.addEventListener(type, take)
            undo.push(() => owner.removeEventListener(type, take))
        }
        return part
    }

    for (const node of ['part', 'document'] as const) {
        for (const isEnabled of [true, false]) {
            const kind = isEnabled ? 'an enabled' : 'a disabled'
            it(`keeps it in ${kind} target, with a handler on the ${node}`, () => {
                const zone = partOf(document.body, 'zone')
                const target = dropTarget(zone, isEnabled)
                const part = takingPart(zone, node)
                const drag = dragOf([fileItem('a.txt')])
                drag.moveTo(zone)
                expect(drag.moveTo(part)).toEqual({ isTaken: true, effect: 'move' })
                expect(target.isDragging).toBe(false)
                drag.drop()
                expect(target.dropped).toEqual([])
            })
        }
    }

    it('leaves nothing on the target when it also stops the event', () => {
        const zone = partOf(document.body, 'zone')
        const target = dropTarget(zone)
        const part = partOf(zone, 'editor')
        part.addEventListener('drop', event => {
            event.preventDefault()
            event.stopPropagation()
        })
        const drag = dragOf([fileItem('a.txt')])
        drag.moveTo(part)
        drag.drop()
        expect(target.isDragging).toBe(false)
        expect(target.dropped).toEqual([])
    })

    /** Stops the event before the window gets it. The browser repeats `dragover`, and the second one tells. */
    function stoppingPart(zone: Element, takesFiles: boolean) {
        const part = partOf(zone, 'editor')
        for (const type of ['dragenter', 'dragover', 'drop']) {
            part.addEventListener(type, event => {
                if (takesFiles) event.preventDefault()
                event.stopPropagation()
            })
        }
        return part
    }

    it('hides the target around it when it also stops each event', () => {
        const zone = partOf(document.body, 'zone')
        const target = dropTarget(zone)
        const part = stoppingPart(zone, true)
        const drag = dragOf([fileItem('a.txt')])
        drag.moveTo(zone)
        for (let times = 0; times < 4; times++) {
            expect(drag.moveTo(part)).toEqual({ isTaken: true, effect: 'move' })
        }
        expect(target.isDragging).toBe(false)
        drag.moveTo(zone)
        expect(target.isDragging).toBe(true)
    })

    it('is refused when a part stops each event and takes no files', () => {
        const zone = partOf(document.body, 'zone')
        const target = dropTarget(zone)
        const part = stoppingPart(zone, false)
        const drag = dragOf([fileItem('a.txt')])
        drag.moveTo(part)
        for (let times = 0; times < 4; times++) {
            expect(drag.moveTo(part)).toEqual({ isTaken: true, effect: 'none' })
        }
        expect(target.isDragging).toBe(false)
        const text = dragOf([textItem], ['text/plain'])
        text.moveTo(part)
        expect(text.moveTo(part)).toEqual({ isTaken: false, effect: 'move' })
    })
})

describe('an editor of core', () => {
    const told = () => useToastStore.getState().toasts.map(({ body }) => body)

    it('refuses a drag of files with no target on the page, and names the files of a drop', () => {
        const editor = partOf(document.body, 'editor')
        const remove = addDropEditor(editor)
        const drag = dragOf([fileItem('a.txt'), fileItem('b.txt')])
        expect(drag.moveTo(partOf(editor, 'text'))).toEqual({ isTaken: true, effect: 'none' })
        expect(drag.drop()).toBe(true)
        expect(told()).toEqual(['a.txt, b.txt'])
        remove()
        expect(drag.moveTo(editor)).toEqual({ isTaken: false, effect: 'move' })
    })

    it('changes nothing beside it', () => {
        undo.push(addDropEditor(partOf(document.body, 'editor')))
        const drag = dragOf([fileItem('a.txt')])
        const beside = partOf(document.body, 'beside')
        expect(drag.moveTo(beside)).toEqual({ isTaken: false, effect: 'move' })
        expect(drag.drop()).toBe(false)
        expect(told()).toEqual([])
    })

    it('is a part of the target around it', () => {
        const zone = partOf(document.body, 'zone')
        const editor = partOf(zone, 'editor')
        undo.push(addDropEditor(editor))
        const target = dropTarget(zone)
        const drag = dragOf([fileItem('a.txt')])
        expect(drag.moveTo(editor)).toEqual({ isTaken: true, effect: 'copy' })
        drag.drop()
        expect(namesOf(target)).toEqual([['a.txt']])
        expect(told()).toEqual([])
    })
})

describe('an input for files', () => {
    function inputIn(parent: Element) {
        const input = document.createElement('input')
        input.type = 'file'
        parent.append(input)
        return input
    }

    it('keeps its own drop in a zone and beside it', () => {
        const zone = partOf(document.body, 'zone')
        const target = dropTarget(zone)
        for (const parent of [zone, document.body]) {
            const drag = dragOf([fileItem('a.txt')])
            drag.moveTo(zone)
            expect(drag.moveTo(inputIn(parent))).toEqual({ isTaken: false, effect: 'move' })
            expect(target.isDragging).toBe(false)
            expect(drag.drop()).toBe(false)
        }
        expect(target.dropped).toEqual([])
    })

    it('is a part of the zone when it is disabled', () => {
        const zone = partOf(document.body, 'zone')
        const target = dropTarget(zone)
        const input = inputIn(zone)
        input.disabled = true
        const drag = dragOf([fileItem('a.txt')])
        drag.moveTo(input)
        drag.drop()
        expect(namesOf(target)).toEqual([['a.txt']])
    })
})

it('gives the drag to the innermost target, also when the outer one came later', () => {
    const outer = partOf(document.body, 'outer')
    const inner = partOf(outer, 'inner')
    const within = dropTarget(inner)
    const around = dropTarget(outer)
    const drag = dragOf([fileItem('a.txt')])
    drag.moveTo(outer)
    expect([around.isDragging, within.isDragging]).toEqual([true, false])
    drag.moveTo(inner)
    expect([around.isDragging, within.isDragging]).toEqual([false, true])
    drag.drop()
    expect(namesOf(within)).toEqual([['a.txt']])
    expect(around.dropped).toEqual([])
})

describe('a folder', () => {
    it('gives no file, and the files beside it stay', () => {
        const zone = partOf(document.body, 'zone')
        const target = dropTarget(zone)
        const drag = dragOf([fileItem('a.txt'), folderItem('photos'), fileItem('b.txt')])
        drag.moveTo(zone)
        drag.drop()
        expect(namesOf(target)).toEqual([['a.txt', 'b.txt']])
        expect(target.dropped[0].hasFolder).toBe(true)
    })

    it('is not told for a drop of files only', () => {
        const zone = partOf(document.body, 'zone')
        const target = dropTarget(zone)
        // Some browsers also give the address of the file, as a text
        const drag = dragOf([textItem, fileItem('a.txt')])
        drag.moveTo(zone)
        drag.drop()
        expect(target.dropped).toMatchObject([{ hasFolder: false }])
        expect(namesOf(target)).toEqual([['a.txt']])
    })
})
