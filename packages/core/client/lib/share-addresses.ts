/** `MOST_SHARE_FILES` of `signShareFiles`. */
const MOST_RECORDS = 100

/**
 * The `renewUrl` of each file of a page with many files, such as the list of a shared folder. The files that fail while a
 * request runs wait, and go together in the next one, so one request runs at a time. `ask` gives the new address for each
 * record, in the same order, and null for a record that is not in the link any more.
 *
 *     const [renew] = useState(() => batchShareAddresses(askForAddresses))
 *     const source = { ...file, renewUrl: () => renew(file.record) }
 *
 * It never rejects: after a failure each file of the request gets null, and its viewer shows "Try again".
 */
export function batchShareAddresses(
    ask: (records: string[]) => Promise<(string | null)[]>
): (record: string) => Promise<string | null> {
    const waiting = new Map<string, ((url: string | null) => void)[]>()
    let isRunning = false
    // `async`, because `ask` can also throw before it gives a promise
    const askNow = async (records: string[]) => ask(records)

    async function sendNext() {
        const records = [...waiting.keys()].slice(0, MOST_RECORDS)
        const listeners = records.map(record => waiting.get(record) ?? [])
        for (const record of records) waiting.delete(record)
        // The failure is that of each file, which its viewer shows
        const urls = await askNow(records).catch(() => [])
        for (const [index, tell] of listeners.entries()) {
            for (const listener of tell) listener(urls[index] ?? null)
        }
    }

    async function run() {
        isRunning = true
        try {
            // The files of one render fail one after the other, in the same turn
            await Promise.resolve()
            while (waiting.size > 0) await sendNext()
        } finally {
            isRunning = false
        }
    }

    return record =>
        new Promise(resolve => {
            waiting.set(record, [...(waiting.get(record) ?? []), resolve])
            if (!isRunning) void run()
        })
}
