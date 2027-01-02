// A phone has no DOM parser and no view of the editor in the app: see `dom-reads.ts`. An empty value would hide the loss
// of content from a new caller, so each read throws.

const noDom = () => new Error('The phone app has no DOM for the editor')

export const attributeOf = (_element: Element, _name: string): string | null => {
    throw noDom()
}

export const keyOf = (_event: KeyboardEvent): string => {
    throw noDom()
}
