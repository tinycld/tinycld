// The reads of a DOM object in code of the editor that a phone also loads: `richTextCopy` builds the extensions there,
// with no DOM. Only a DOM parser or a view of the editor calls the callbacks that read, so a phone calls none of these.
// The page of the WebView takes this file, and the app of a phone takes `dom-reads.native.ts`.

export const attributeOf = (element: Element, name: string) => element.getAttribute(name)

export const keyOf = (event: KeyboardEvent) => event.key
