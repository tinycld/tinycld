import type { Page } from '@playwright/test'

/** Everything that a script of the page can read of what the browser keeps. */
export const readableStores = (page: Page) =>
    page.evaluate(() => ({
        cookie: document.cookie,
        local: Object.entries(localStorage),
        session: Object.entries(sessionStorage),
    }))

interface Hook {
    memoizedState: unknown
    next: Hook | null
}

/** A component or an element in the tree of React. */
interface Fiber {
    memoizedState: unknown
    child: Fiber | null
    sibling: Fiber | null
    return: Fiber | null
    stateNode: unknown
}

/**
 * The count of the states of React components that hold `text`. The screen does not show the state of a closed dialog.
 * React has no API for this, so the names of the fields are those of React itself.
 */
export const reactStatesWith = (page: Page, text: string) =>
    page.evaluate(wanted => {
        if (wanted === '') throw new Error('Each state holds an empty text')
        const root = document.querySelector('[data-testid="app-frame"]')
        const key = Object.keys(root ?? {}).find(name => name.startsWith('__reactFiber$'))
        if (root === null || key === undefined) throw new Error('React has no tree here')
        let top = (root as unknown as Record<string, Fiber>)[key]
        while (top.return !== null) top = top.return

        const holds = (state: unknown) => {
            try {
                return JSON.stringify(state)?.includes(wanted) ?? false
            } catch {
                // An object with a circle, such as an element. A state with a link is a plain object
                return false
            }
        }
        let count = 0
        // The current tree: React keeps the state before the last change in a second one
        const rest: (Fiber | null)[] = [(top.stateNode as { current: Fiber }).current]
        while (rest.length > 0) {
            const fiber = rest.pop()
            if (!fiber) continue
            rest.push(fiber.sibling, fiber.child)
            let hook = fiber.memoizedState as Hook | null
            while (hook !== null && typeof hook === 'object' && 'next' in hook) {
                if (holds(hook.memoizedState)) count++
                hook = hook.next
            }
        }
        return count
    }, text)

/** The lines of the console and the addresses of the requests, from now on. A log server or a proxy can keep both. */
export function recordPage(page: Page): string[] {
    const lines: string[] = []
    page.on('console', message => lines.push(message.text()))
    page.on('request', request => lines.push(request.url()))
    return lines
}
