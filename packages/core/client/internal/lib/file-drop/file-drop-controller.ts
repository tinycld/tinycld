// The drop targets of the page. One set of listeners on the window decides for all of them, and not one set on each
// element: React runs its handlers on the document, so only the window knows if an inner part already took the drag.

export interface DroppedFiles {
    /** With no folder: a browser gives a `File` for a folder too, and nothing can read it. */
    files: File[]
    hasFolder: boolean
}

export interface DropTarget {
    isEnabled: () => boolean
    onDragging: (isDragging: boolean) => void
    onDrop: (dropped: DroppedFiles) => void
}

const targets = new Map<EventTarget, DropTarget>()
let shown: DropTarget | null = null
/** The element that the drag entered last. */
let entered: EventTarget | null = null

function show(next: DropTarget | null): void {
    if (shown === next) return
    const last = shown
    shown = next
    last?.onDragging(false)
    next?.onDragging(true)
}

const hide = () => show(null)

/**
 * Takes a drag of files for the innermost target below the pointer. Also for a disabled one: a browser opens a file that
 * nobody takes in the place of the app.
 */
function takeDrag(event: DragEvent): DropTarget | undefined {
    if (event.defaultPrevented || !event.dataTransfer?.types.includes('Files')) return
    const element = event.composedPath().find(node => targets.has(node))
    if (element === undefined) return
    event.preventDefault()
    return targets.get(element)
}

const enabledOnly = (target: DropTarget | undefined) => (target?.isEnabled() ? target : null)

function onEnterFirst(event: DragEvent): void {
    entered = event.target
}

function onEnter(event: DragEvent): void {
    takeDrag(event)
}

/** It comes many times each second, also when the pointer does not move. */
function onOver(event: DragEvent): void {
    const target = takeDrag(event)
    const open = enabledOnly(target)
    if (target && event.dataTransfer) event.dataTransfer.dropEffect = open ? 'copy' : 'none'
    show(open)
}

function onLeave(event: DragEvent): void {
    // A browser enters the new element before it leaves the old one. With no new one, the drag left the window or ended.
    if (event.target === entered) hide()
}

function onDrop(event: DragEvent): void {
    const target = enabledOnly(takeDrag(event))
    if (target && event.dataTransfer) target.onDrop(droppedFiles(event.dataTransfer))
}

function droppedFiles({ items }: DataTransfer): DroppedFiles {
    const dropped = Array.from(items)
    const notFolders = dropped.filter(item => !item.webkitGetAsEntry()?.isDirectory)
    return {
        // Null for a text, which some browsers give beside the files
        files: notFolders.map(item => item.getAsFile()).filter(file => file !== null),
        hasFolder: notFolders.length < dropped.length,
    }
}

function listen(signal: AbortSignal): void {
    const first = { capture: true, signal }
    window.addEventListener('dragenter', onEnterFirst, first)
    window.addEventListener('dragenter', onEnter, { signal })
    window.addEventListener('dragover', onOver, { signal })
    window.addEventListener('dragleave', onLeave, first)
    // Before the handlers of the page, because one of them can stop the event
    window.addEventListener('drop', hide, first)
    window.addEventListener('drop', onDrop, { signal })
    // The page can miss the end of a drag, for example over an element that is gone. During a drag, no pointer event comes.
    window.addEventListener('pointermove', hide, first)
}

let listening: AbortController | null = null

/** Makes an element a target for files, until the call of the function that it gives. For web only. */
export function addDropTarget(element: HTMLElement, target: DropTarget): () => void {
    targets.set(element, target)
    if (listening === null) {
        listening = new AbortController()
        listen(listening.signal)
    }
    return () => {
        if (targets.get(element) === target) targets.delete(element)
        if (shown === target) hide()
        if (targets.size > 0) return
        listening?.abort()
        listening = null
    }
}
