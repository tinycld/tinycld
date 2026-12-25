// The path of the page that shows, for the layers of native. `page-focus.native.ts` gives the reader, so a layer does not
// import the navigation.
let read = () => ''

export function setPagePath(reader: () => string): void {
    read = reader
}

export const pagePath = (): string => read()
