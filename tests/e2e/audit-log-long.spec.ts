// The audit log with more than 1,000 entries.
import { insertAsOwner, insertLabels, openAuditLog, rowWith, sharedLabel } from './audit-log-seed'
import { expect, test } from './harness/test'
import { login } from './helpers'

// A server of its own: the run pages to the end of the log, so the entries of other tests would make it longer
test.use({ seedEnv: 'test-auditlong' })

// raw write: more than 1,000 labels are too many for the form
test('the log pages past 1,000 entries to its first one', async ({ page, server }) => {
    await insertAsOwner(server, 'core/labels', [sharedLabel('Mass before')])
    for (const part of [0, 1, 2, 3, 4, 5]) await insertLabels(server, `Mass${part}`, 200)
    await login(page)
    await openAuditLog(page)
    await page.getByTestId('audit-type').click()
    await page.getByTestId('audit-type-core/labels').click()
    await expect(rowWith(page, 'Mass5').first()).toBeVisible()
    await page.getByTestId('audit-list').hover()
    await expect(async () => {
        await page.mouse.wheel(0, 20_000)
        const more = page.getByTestId('audit-load-more')
        if (await more.isVisible()) await more.click({ timeout: 1_000 })
        await expect(rowWith(page, 'Mass before')).toBeVisible({ timeout: 250 })
        // Each page is one try, and the default waits a second between two
    }).toPass({ intervals: [50] })
    // The seed can have older labels. The end of the log has no way on
    await expect(async () => {
        await page.mouse.wheel(0, 20_000)
        const more = page.getByTestId('audit-load-more')
        if (await more.isVisible()) await more.click({ timeout: 1_000 })
        await expect(more).toBeHidden({ timeout: 250 })
    }).toPass({ intervals: [50] })
    await expect(page.getByTestId('audit-show-older')).toBeHidden()
    await expect(page.getByTestId('audit-more-failure')).toBeHidden()
})
