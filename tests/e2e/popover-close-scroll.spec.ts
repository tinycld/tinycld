// A popover gives the focus back to its button when it closes. The page can be scrolled by then, and a screen can close a
// popover because of the scroll: the focus return must not scroll the page back to the button.
//
// The popover is the trigger menu of the rule builder: its button is at the top of a page that scrolls in a low window.
import { expect, test } from './harness/test'
import { login, openSettingsItem } from './helpers'

const VIEWPORT = { width: 1280, height: 360 }

test('a popover that closes after a scroll leaves the page where it is', async ({ page }) => {
    await login(page)
    await openSettingsItem(page, 'Rules')
    await page.getByTestId('rule-new').click()
    await page.setViewportSize(VIEWPORT)

    const trigger = page.getByRole('button', { name: /^Trigger: / })
    await trigger.click()
    const option = page.getByTestId('trigger-option-core:user-added')
    await expect(option).toBeVisible()

    // Not with the wheel: the open menu takes it
    const top = await trigger.evaluate(element => {
        let page = element.parentElement
        while (page && page.scrollHeight <= page.clientHeight) page = page.parentElement
        if (!page) throw new Error('the page does not scroll')
        page.setAttribute('data-testid', 'scrolled-page')
        page.scrollTop = page.scrollHeight
        return page.scrollTop
    })
    expect(top).toBeGreaterThan(0)
    await expect(trigger).not.toBeInViewport()

    await page.keyboard.press('Escape')
    await expect(option).toHaveCount(0)
    await expect(trigger).toBeFocused()
    await expect
        .poll(() => page.getByTestId('scrolled-page').evaluate(element => element.scrollTop))
        .toBe(top)
})
