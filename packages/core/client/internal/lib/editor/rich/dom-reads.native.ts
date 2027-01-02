// A phone has no DOM parser and no view of the editor in the app: see `dom-reads.ts`.

export const attributeOf = (_element: Element, _name: string): string | null => null

export const keyOf = (_event: KeyboardEvent) => ''
