import { setPackageAccess } from './harness/accounts'
import { expect, test } from './harness/test'
import { login, loginAs } from './helpers'
import { downloadReport, pressToolbar } from './report-view-helpers'
import { hubRow, openReportsHub, rowMenu, SHIPPED_TITLE, uniqueName } from './reports-helpers'

/**
 * A shipped report, against the salesstub package: the package provides it, and the
 * server saves it, published and owned by the first owner. Its formula uses `if`,
 * which the builder edits (OQ2); a rename saves it unchanged. The seeded owner reads
 * it: Delete is not offered for it, and Save as keeps a copy that the reader owns and
 * can delete.
 */
test.describe('a shipped report', () => {
    test('a guest with access to its package runs and exports it, and saves no copy', async ({
        page,
        server,
        newMember,
    }) => {
        const guest = await newMember('guest')
        await setPackageAccess(server, guest.id, 'salesstub', 'readonly')
        await loginAs(page, guest.email, guest.password)
        await openReportsHub(page)
        await page.getByTestId('reports-hub-tab-published').click()
        const row = hubRow(page, SHIPPED_TITLE)
        await expect(row).toHaveCount(1)

        await row.locator('[data-testid^="reports-hub-row-menu-"]').click()
        await expect(page.getByTestId('reports-hub-action-open')).toBeVisible()
        await expect(page.getByTestId('reports-hub-action-duplicate')).toHaveCount(0)
        await page.getByTestId('reports-hub-action-open').click()
        await expect(page.getByTestId('report-title')).toHaveText(SHIPPED_TITLE)
        await expect(
            page.getByTestId('report-table').or(page.getByTestId('report-empty'))
        ).toBeVisible()
        await expect(page.getByTestId('report-copy-link')).toBeVisible()
        await expect(page.getByTestId('report-save-as')).toHaveCount(0)
        await expect(page.getByTestId('report-edit-open')).toHaveCount(0)

        const download = await downloadReport(page, 'csv')
        expect(download.suggestedFilename()).toContain('.csv')
    })

    test('is published, cannot be deleted, and a copy edits its formula and saves it unchanged', async ({
        page,
    }) => {
        await login(page)
        await openReportsHub(page)
        await page.getByTestId('reports-hub-tab-published').click()
        const row = hubRow(page, SHIPPED_TITLE)
        await expect(row).toHaveCount(1)

        // An admin may delete a published report, but never one a package ships.
        await row.locator('[data-testid^="reports-hub-row-menu-"]').click()
        await expect(page.getByTestId('reports-hub-action-open')).toBeVisible()
        await expect(page.getByTestId('reports-hub-action-duplicate')).toBeVisible()
        await expect(page.getByTestId('reports-hub-action-delete')).toHaveCount(0)
        await page.getByTestId('reports-hub-action-open').click()
        await expect(page.getByTestId('report-title')).toHaveText(SHIPPED_TITLE)

        // The share dialog says who reads a published report: guests too for a shipped one.
        const shareDialog = page.getByTestId('report-share-dialog')
        await pressToolbar(page, 'report-share-open', 'Share')
        await expect(shareDialog).toContainText('Guests with access to the app see it too.')
        await page.getByTestId('report-share-done').click()

        // Save as keeps a copy the reader owns.
        const title = uniqueName('Shipped copy')
        await pressToolbar(page, 'report-save-as', 'Save as…')
        const saveAs = page.getByRole('textbox', { name: 'Save as', exact: true })
        await expect(saveAs).toHaveValue(`Copy of ${SHIPPED_TITLE}`)
        await saveAs.fill(title)
        await saveAs.press('Enter')
        await expect(page.getByTestId('report-title')).toHaveText(title)

        await expect(
            page.getByTestId('report-table').or(page.getByTestId('report-empty'))
        ).toBeVisible()
        await pressToolbar(page, 'report-share-open', 'Share')
        await expect(shareDialog).toContainText('Guests do not.')
        await page.getByTestId('report-share-done').click()
        // The copy's builder edits the if formula (OQ2): its parts are menus.
        await pressToolbar(page, 'report-edit-open', 'Edit report')
        await expect(page.getByTestId('report-builder')).toBeVisible()
        const formula = 'report-builder-column-3-formula'
        await expect(page.getByTestId(`${formula}-root-part`)).toHaveText('If')
        await expect(page.getByTestId(`${formula}-summary`)).toHaveText(
            '= if Amount > Cost then Amount else Cost'
        )

        // A rename saves the formula exactly as it was.
        const renamed = `${title} renamed`
        await page.getByTestId('report-builder-title').fill(renamed)
        await page.getByTestId('report-builder-save').click()
        await expect(page.getByTestId('report-builder')).toBeHidden()
        await expect(page.getByTestId('report-title')).toHaveText(renamed)

        // The saved formula is the one of the shipped report
        await pressToolbar(page, 'report-edit-open', 'Edit report')
        await expect(page.getByTestId(`${formula}-root-part`)).toHaveText('If')
        await expect(page.getByTestId(`${formula}-summary`)).toHaveText(
            '= if Amount > Cost then Amount else Cost'
        )
        await expect(page.getByTestId('report-builder-column-3-label')).toHaveValue('Larger')
        await page.getByTestId('report-builder-close').click()

        // The copy is the reader's own, and no shipped report: it is in "Mine", and can go.
        // Back goes to the report that the copy was made from, and Back again to the hub.
        await page.getByTestId('report-back').click()
        await expect(page.getByTestId('report-title')).toHaveText(SHIPPED_TITLE)
        await page.getByTestId('report-back').click()
        await page.getByTestId('reports-hub-tab-mine').click()
        await rowMenu(page, renamed).click()
        await expect(page.getByTestId('reports-hub-action-delete')).toBeVisible()
    })
})
