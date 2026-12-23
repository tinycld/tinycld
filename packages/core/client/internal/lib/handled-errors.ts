const handled = new WeakSet<object>()

const isObject = (error: unknown): error is object => typeof error === 'object' && error !== null

/** Notes that a mutation tells the user about this error, so that the caller of `mutateAsync` shows nothing more. */
export function noteHandled(error: unknown): void {
    if (isObject(error)) handled.add(error)
}

/** Another part of the app has the task to tell the user about this error. */
export const isHandled = (error: unknown): boolean => isObject(error) && handled.has(error)
