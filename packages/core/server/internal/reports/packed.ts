/** The report does not fit in the memory of the call. A person can choose a smaller one. */
export class TooLarge extends Error {
    constructor() {
        super('the report does not fit in the memory of the call')
        this.name = 'TooLarge'
    }
}

/** The values that are open at one time. */
const BLOCK = 64

/**
 * A long list of values, each as its JSON in bytes: an object takes about five times the memory. It throws `TooLarge` past
 * `mostBytes`, because the end of the memory of a call gives no answer that a person understands. Read it in order: it opens
 * one block at a time.
 */
export class PackedList<T> {
    readonly #blocks: Uint8Array[] = []
    #last: T[] = []
    #bytes = 0
    #open: { readonly index: number; readonly values: readonly T[] } | undefined

    constructor(readonly mostBytes: number) {}

    /** Counts other data of the report, which has its place in the same memory. */
    reserve(bytes: number) {
        this.#bytes += bytes
        if (this.#bytes > this.mostBytes) throw new TooLarge()
    }

    get length() {
        return this.#blocks.length * BLOCK + this.#last.length
    }

    push(value: T) {
        this.#last.push(value)
        if (this.#last.length < BLOCK) return
        const block = new TextEncoder().encode(JSON.stringify(this.#last))
        this.reserve(block.length)
        this.#blocks.push(block)
        this.#last = []
    }

    at(index: number): T | undefined {
        return this.#block(Math.floor(index / BLOCK))[index % BLOCK]
    }

    *[Symbol.iterator](): Generator<T> {
        for (let index = 0; index <= this.#blocks.length; index++) yield* this.#block(index)
    }

    #block(index: number): readonly T[] {
        const block = this.#blocks[index]
        if (!block) return index === this.#blocks.length ? this.#last : []
        if (this.#open?.index !== index) {
            this.#open = { index, values: JSON.parse(new TextDecoder().decode(block)) }
        }
        return this.#open.values
    }
}
