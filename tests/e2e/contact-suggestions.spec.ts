// The suggestions of a recipient field come from the package that keeps an address book, through the slot
// `core.contactSuggestions`. `searchalphastub` gives the entry, and its landing page shows it. No page of core uses
// `ContactSuggestions`, so no test draws it with no such package.
import { expect, test } from './harness/test'
import { login, navigateToPackage } from './helpers'

test('a page shows the suggestions of the package that gives them', async ({ page }) => {
    await login(page)
    await navigateToPackage(page, 'searchalphastub')
    const field = page.getByRole('textbox', { name: 'Recipient' })
    const found = page.getByTestId('contact-suggestion')

    await field.fill('ada')
    await expect(found).toHaveText(['Ada Lovelace <ada@example.com>'])

    await field.fill('example.com')
    await expect(found).toHaveCount(2)

    await field.fill('nobody')
    await expect(found).toHaveCount(0)
})
