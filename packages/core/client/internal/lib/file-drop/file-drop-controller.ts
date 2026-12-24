// The drop targets of the page. One set of listeners on the window decides for all of them, and not one set on each
// element: React runs its handlers on the document, so only the window knows if an inner part already took the drag.
// While there is a target, a drag of files that nobody takes is refused: a browser opens it in the place of the app.
// Over an editor of core it is refused also with no target.
// One gap stays: over a part that stops the events, only the second `dragover` shows that nobody takes the drag, so a drop
// between the first and the second one can still open the file.
import { tellNotAdded } from './drop-messages'
import { type DroppedFiles, droppedFiles } from './dropped-files'

export interface DropTarget {
    isEnabled: () => boolean
    onDragging: (isDragging: boolean) => void
    onDrop: (dropped: DroppedFiles) => void
}

const targets = new Map<EventTarget, DropTarget>()
const editors = new Set<EventTarget>()
let shown: DropTarget | null = null
/** The element that the drag entered last. */
let entered: EventTarget | null = null
/** The last `dragover` over `entered`, until it comes back to the window. It stays when a part of the page stops it. */
let pending: { event: DragEvent; isRefused: boolean } | null = null

function show(next: DropTarget | null): void {
    if (shown === next) return
    const last = shown
    shown = next
    last?.onDragging(false)
    next?.onDragging(true)
}

const hide = () => show(null)

const isOverEditor = (event: DragEvent) => event.composedPath().some(node => editors.has(node))

/** A drag of files that the page must answer. An input for files takes them itself, with no code. */
function isForPage(event: DragEvent): boolean {
    const { defaultPrevented, dataTransfer, target } = event
    if (defaultPrevented || !dataTransfer?.types.includes('Files')) return false
    if (targets.size === 0 && !isOverEditor(event)) return false
    return !(target instanceof HTMLInputElement && target.type === 'file' && !target.disabled)
}

/** The innermost target below the pointer, when it is enabled. A disabled one does not give the drag to one around it. */
function openTargetOf(event: DragEvent): DropTarget | null {
    const element = event.composedPath().find(node => targets.has(node))
    const target = element && targets.get(element)
    return target?.isEnabled() ? target : null
}

/** Stops the default action of the browser. Gives the target that gets the files. */
function takeDrag(event: DragEvent): DropTarget | null {
    if (!isForPage(event)) return null
    event.preventDefault()
    const target = openTargetOf(event)
    if (event.dataTransfer) event.dataTransfer.dropEffect = target ? 'copy' : 'none'
    return target
}

function onEnterFirst(event: DragEvent): void {
    entered = event.target
    pending = null
}

/** `dragover` comes many times each second, also when the pointer does not move. */
function onOverFirst(event: DragEvent): void {
    // Also here, for a target that mounts during the drag, as the first one of the page
    entered = event.target
    const last = pending
    pending = { event, isRefused: false }
    if (last === null) return
    // A part of the page stops the events, so the drag is not for a target around it
    hide()
    const isIgnored = last.isRefused || !last.event.defaultPrevented
    if (!isIgnored || !isForPage(event)) return
    // The part stops the events and does not take the files, so the browser would open them
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'
    pending.isRefused = true
}

function onOver(event: DragEvent): void {
    pending = null
    show(takeDrag(event))
}

function onLeave(event: DragEvent): void {
    // A browser enters the new element before it leaves the old one. With no new one, the drag left the window or ended.
    if (event.target === entered) hide()
}

function onDrop(event: DragEvent): void {
    if (!isForPage(event) || !event.dataTransfer) return
    const target = takeDrag(event)
    const dropped = droppedFiles(event.dataTransfer)
    if (target) target.onDrop(dropped)
    // Elsewhere the pointer showed that nobody takes the files. An editor can keep the drag until the drop.
    else if (isOverEditor(event)) tellNotAdded(dropped)
}

/**
 * For a part that takes only some files of a drop, and stops the event so that the page does not take these too. Call it
 * in the handler of the drop. The target around the part gets the other files. With none, the user gets a message.
 */
export function passOnFiles(event: DragEvent, rest: DroppedFiles): void {
    if (rest.files.length === 0 && !rest.hasFolder) return
    const target = openTargetOf(event)
    if (target) target.onDrop(rest)
    else tellNotAdded(rest)
}

function listen(signal: AbortSignal): void {
    const first = { capture: true, signal }
    window.addEventListener('dragenter', onEnterFirst, first)
    window.addEventListener('dragenter', takeDrag, { signal })
    window.addEventListener('dragover', onOverFirst, first)
    window.addEventListener('dragover', onOver, { signal })
    window.addEventListener('dragleave', onLeave, first)
    // Before the handlers of the page, because one of them can stop the event
    window.addEventListener('drop', hide, first)
    window.addEventListener('drop', onDrop, { signal })
    // The page can miss the end of a drag, for example over an element that is gone. During a drag, no pointer event comes.
    window.addEventListener('pointermove', hide, first)
}

let listening: AbortController | null = null

function startListening(): void {
    if (listening !== null) return
    listening = new AbortController()
    listen(listening.signal)
}

function stopWhenUnused(): void {
    if (targets.size + editors.size > 0) return
    listening?.abort()
    listening = null
    pending = null
}

/** Makes an element a target for files, until the call of the function that it gives. For web only. */
export function addDropTarget(element: HTMLElement, target: DropTarget): () => void {
    targets.set(element, target)
    startListening()
    return () => {
        if (targets.get(element) === target) targets.delete(element)
        if (shown === target) hide()
        stopWhenUnused()
    }
}

/**
 * Marks the element of an editor, until the call of the function that it gives. Files that the editor leaves go to the
 * target around it. With none, the browser does not open them, and a drop gives a message. For web only.
 */
export function addDropEditor(element: HTMLElement): () => void {
    editors.add(element)
    startListening()
    return () => {
        editors.delete(element)
        stopWhenUnused()
    }
}
