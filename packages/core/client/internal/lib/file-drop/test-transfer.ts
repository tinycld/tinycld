export interface Given {
    files?: File[]
    /** The names of folders. A browser gives a `File` for a folder too. */
    folders?: string[]
    plain?: string
    html?: string
}

export const fileOf = (name: string, type = '') => new File(['x'], name, { type })

const fileItem = (file: File, isDirectory: boolean) => ({
    kind: 'file',
    type: file.type,
    getAsFile: () => file,
    webkitGetAsEntry: () => ({ isDirectory }),
})
const textItem = (type: string) => ({
    kind: 'string',
    type,
    getAsFile: () => null,
    webkitGetAsEntry: () => null,
})

/** The data of a drop or of a paste for a unit test: the DOM of the tests knows no folder and not the type `Files`. */
export function transferOf({ files = [], folders = [], plain = '', html = '' }: Given) {
    const texts = [
        { type: 'text/plain', text: plain },
        { type: 'text/html', text: html },
    ].filter(({ text }) => text !== '')
    const textTypes = texts.map(({ type }) => type)
    const hasFiles = files.length + folders.length > 0
    return {
        types: [...textTypes, ...(hasFiles ? ['Files'] : [])],
        items: [
            ...textTypes.map(textItem),
            ...files.map(file => fileItem(file, false)),
            ...folders.map(name => fileItem(fileOf(name), true)),
        ],
        dropEffect: 'none',
        getData: (wanted: string) => texts.find(({ type }) => type === wanted)?.text ?? '',
    }
}

/** A drop or a paste with this data. */
export function eventWith(type: 'drop' | 'paste', given: Given): Event {
    const event = new Event(type, { bubbles: true, cancelable: true })
    const name = type === 'drop' ? 'dataTransfer' : 'clipboardData'
    Object.defineProperty(event, name, { value: transferOf(given) })
    return event
}
