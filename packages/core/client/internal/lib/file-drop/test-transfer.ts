export interface Given {
    files?: File[]
    /** The names of folders. A browser gives a `File` for a folder too. */
    folders?: string[]
    /** The names of files that the browser does not give. */
    unreadable?: string[]
    plain?: string
    html?: string
}

export const fileOf = (name: string, type = '') => new File(['x'], name, { type })

const fileItem = (file: File, isDirectory: boolean) => ({
    kind: 'file',
    type: file.type,
    getAsFile: () => file,
    webkitGetAsEntry: () => ({ isDirectory, name: file.name }),
})
const unreadableItem = (name: string) => ({
    kind: 'file',
    type: '',
    getAsFile: () => null,
    webkitGetAsEntry: () => ({ isDirectory: false, name }),
})
const textItem = (type: string) => ({
    kind: 'string',
    type,
    getAsFile: () => null,
    webkitGetAsEntry: () => null,
})

/** The data of a drop or of a paste for a unit test: the DOM of the tests knows no folder and not the type `Files`. */
export function transferOf(given: Given) {
    const { files = [], folders = [], unreadable = [], plain = '', html = '' } = given
    const texts = [
        { type: 'text/plain', text: plain },
        { type: 'text/html', text: html },
    ].filter(({ text }) => text !== '')
    const textTypes = texts.map(({ type }) => type)
    const hasFiles = files.length + folders.length + unreadable.length > 0
    return {
        types: [...textTypes, ...(hasFiles ? ['Files'] : [])],
        items: [
            ...textTypes.map(textItem),
            ...files.map(file => fileItem(file, false)),
            ...folders.map(name => fileItem(fileOf(name), true)),
            ...unreadable.map(unreadableItem),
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
