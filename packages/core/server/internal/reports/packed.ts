/** The report does not fit in the memory of the call. A person can choose a smaller one. */
export class TooLarge extends Error {
    constructor(message = 'the report does not fit in the memory of the call') {
        super(message)
        this.name = 'TooLarge'
    }
}

/** A shorter period does not help, so the person reads this text in place of the one of the format. */
export class TooManyChildRows extends TooLarge {
    constructor() {
        super(
            'One row of this report has too many child rows for a file. Filter the child rows, or remove them from the report.'
        )
        this.name = 'TooManyChildRows'
    }
}

/** The values that are open at one time. Long ones are fewer: a block with this length of JSON is full. */
const BLOCK = 64
const BLOCK_TEXT = 32 * 1024

interface Block {
    /** The index of its first value. */
    readonly start: number
    readonly bytes: Uint8Array
}

/**
 * A long list of values, each as its JSON in bytes: an object takes about five times the memory. It throws `TooLarge` past
 * `mostBytes`, because the end of the memory of a call gives no answer that a person understands. Read it in order: it opens
 * one block at a time.
 */
export class PackedList<T> {
    readonly #blocks: Block[] = []
    /** The values after the last block, and the JSON of each one. */
    #last: T[] = []
    #texts: string[] = []
    #textLength = 0
    /** The index of the first of them. */
    #start = 0
    #bytes = 0
    #open: { readonly index: number; readonly values: readonly T[] } | undefined

    constructor(readonly mostBytes: number) {}

    /** Counts other data of the report, which has its place in the same memory. */
    reserve(bytes: number) {
        this.#bytes += bytes
        if (this.#bytes > this.mostBytes) throw new TooLarge()
    }

    /** Removes all values and counts. Their memory is then free for the next step of the call. */
    clear() {
        this.#blocks.length = 0
        this.#last = []
        this.#texts = []
        this.#textLength = 0
        this.#start = 0
        this.#bytes = 0
        this.#open = undefined
    }

    get length() {
        return this.#start + this.#last.length
    }

    push(value: T) {
        const text = JSON.stringify(value)
        this.#last.push(value)
        this.#texts.push(text)
        this.#textLength += text.length
        if (this.#last.length < BLOCK && this.#textLength < BLOCK_TEXT) return
        const bytes = new TextEncoder().encode(`[${this.#texts.join(',')}]`)
        this.reserve(bytes.length)
        this.#blocks.push({ start: this.#start, bytes })
        this.#start += this.#last.length
        this.#last = []
        this.#texts = []
        this.#textLength = 0
    }

    at(index: number): T | undefined {
        if (index >= this.#start) return this.#last[index - this.#start]
        const block = this.#blockOf(index)
        return this.#valuesOf(block)[index - this.#startOf(block)]
    }

    *[Symbol.iterator](): Generator<T> {
        for (const block of this.#blocks.keys()) yield* this.#valuesOf(block)
        yield* this.#last
    }

    #startOf(block: number): number {
        return this.#blocks[block]?.start ?? this.#start
    }

    /** The block that has the value: most often the open one or the one after it. */
    #blockOf(index: number): number {
        const open = this.#open?.index ?? 0
        const isIn = (block: number) =>
            this.#startOf(block) <= index && index < this.#startOf(block + 1)
        if (isIn(open)) return open
        if (isIn(open + 1)) return open + 1
        let [low, high] = [0, this.#blocks.length - 1]
        while (low < high) {
            const middle = Math.ceil((low + high) / 2)
            if (this.#startOf(middle) <= index) low = middle
            else high = middle - 1
        }
        return low
    }

    #valuesOf(index: number): readonly T[] {
        if (this.#open?.index !== index) {
            const text = new TextDecoder().decode(this.#blocks[index]?.bytes)
            this.#open = { index, values: JSON.parse(text) }
        }
        return this.#open.values
    }
}
