// The body of an upload as it is read. It fails when it is over the limit of its field. The server ends a body that is
// too slow.

/** `body`, which fails at the first byte over `limit`. Its rest is not read. `arrived` runs at each part. */
export function watchedBody(
    body: ReadableStream<Uint8Array>,
    limit: number,
    arrived: () => Promise<void>
) {
    const reader = body.getReader()
    let read = 0
    let isOverLimit = false
    const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
            const next = await reader.read()
            if (next.done) return controller.close()
            await arrived()
            read += next.value.byteLength
            if (read <= limit) return controller.enqueue(next.value)
            isOverLimit = true
            controller.error(new Error('over_limit'))
            await reader.cancel()
        },
    })
    return { stream, isOverLimit: () => isOverLimit }
}
