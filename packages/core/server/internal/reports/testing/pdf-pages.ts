// The pages of a PDF, as a person sees them. The reader is the one of the PDF viewer.
import { createRequire } from 'node:module'

interface Page {
    readonly view: readonly number[]
    getTextContent(): Promise<{ items: { str?: string; transform: readonly number[] }[] }>
    getOperatorList(): Promise<{ fnArray: number[]; argsArray: readonly unknown[][] }>
}
interface Task {
    readonly promise: Promise<{ numPages: number; getPage(number: number): Promise<Page> }>
    destroy(): Promise<void>
}
/** What this file uses of `pdfjs-dist`. A server file may not import `react-pdf`, which has its types. */
interface Reader {
    readonly OPS: Readonly<Record<'setFillRGBColor' | 'setStrokeRGBColor', number>>
    getDocument(source: { data: Uint8Array }): Task
}

const ofViewer = createRequire(createRequire(import.meta.url).resolve('react-pdf'))
const reader: Reader = ofViewer('pdfjs-dist/legacy/build/pdf.mjs')

interface SeenPage {
    /** In points: a Letter page has 612 x 792. */
    readonly size: readonly number[]
    /** The text of each line, from the top to the bottom. */
    readonly lines: readonly string[]
    /** Each color of the page, as #rrggbb. */
    readonly colors: ReadonlySet<string>
}

async function linesOf(page: Page): Promise<string[]> {
    const { items } = await page.getTextContent()
    const lines = new Map<number, { left: number; text: string }[]>()
    for (const item of items) {
        if (!item.str?.trim()) continue
        const [left, bottom] = [Number(item.transform[4]), Math.round(Number(item.transform[5]))]
        lines.set(bottom, [...(lines.get(bottom) ?? []), { left, text: item.str }])
    }
    return [...lines]
        .sort(([a], [b]) => b - a)
        .map(([, texts]) => texts.sort((a, b) => a.left - b.left).map(({ text }) => text))
        .map(texts => texts.join(' '))
}

async function colorsOf(page: Page): Promise<Set<string>> {
    const { fnArray, argsArray } = await page.getOperatorList()
    const { setFillRGBColor, setStrokeRGBColor } = reader.OPS
    const isColor = (_: unknown, i: number) =>
        fnArray[i] === setFillRGBColor || fnArray[i] === setStrokeRGBColor
    return new Set(argsArray.filter(isColor).map(([color]) => String(color)))
}

export async function pdfPages(bytes: Uint8Array): Promise<SeenPage[]> {
    // The reader takes the bytes away from the caller
    const task = reader.getDocument({ data: bytes.slice() })
    try {
        const file = await task.promise
        const pages: SeenPage[] = []
        for (let i = 1; i <= file.numPages; i++) {
            const page = await file.getPage(i)
            const [, , ...size] = page.view
            pages.push({ size, lines: await linesOf(page), colors: await colorsOf(page) })
        }
        return pages
    } finally {
        await task.destroy()
    }
}
