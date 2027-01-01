import type { Page } from '@playwright/test'
import { expect } from './harness/test'

/** 44 pt, less what the layout rounds away. */
const SMALLEST = 43.5

const BUTTONS = 'button:visible, [role="button"]:visible'

/** The controls under `root` that are smaller than a finger, each with what names it. */
export async function smallButtons(
    page: Page,
    root: string,
    controls = BUTTONS
): Promise<string[]> {
    const found = page.locator(root).locator(controls)
    await expect(found.first()).toBeVisible()
    return found.evaluateAll(
        (els, smallest) =>
            els.flatMap(el => {
                const { width, height } = el.getBoundingClientRect()
                if (width >= smallest && height >= smallest) return []
                const name =
                    el.getAttribute('data-testid') ??
                    el.getAttribute('aria-label') ??
                    el.textContent
                return [`${name} ${Math.round(width)}x${Math.round(height)}`]
            }),
        SMALLEST
    )
}
