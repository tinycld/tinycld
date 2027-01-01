// The suggestions of a recipient field come from the package that keeps an address book, through the slot
// `core.contactSuggestions`. `searchalphastub` gives the entry, and its landing page shows it. No page of core uses
// `ContactSuggestions`, so no test draws it with no such package.
// The component draws only the first entry of the slot, by `order` and then by the name of the package. An entry of a
// package that the user cannot open does not count. So the user of this test can open `searchalphastub` only, and an
// app with a feature that gives an entry shows the same.
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { setPackageAccess } from './harness/accounts'
import { expect, test } from './harness/test'
import { isPackageLinked, loginAs, navigateToPackage } from './helpers'

const GIVER = 'searchalphastub'
const PACKAGES_DIR = resolve(import.meta.dirname, '../../packages')

const otherPackages = () =>
    readdirSync(PACKAGES_DIR).filter(
        name => name !== 'core' && name !== GIVER && isPackageLinked(name)
    )

test('a page shows the suggestions of the package that gives them', async ({
    page,
    server,
    newMember,
}) => {
    const { id, email, password } = await newMember()
    for (const name of otherPackages()) await setPackageAccess(server, id, name, 'none')
    await loginAs(page, email, password)
    await navigateToPackage(page, GIVER)
    const field = page.getByRole('textbox', { name: 'Recipient' })
    const found = page.getByTestId('contact-suggestion')

    await field.fill('ada')
    await expect(found).toHaveText(['Ada Lovelace <ada@example.com>'])

    await field.fill('example.com')
    await expect(found).toHaveCount(2)

    await field.fill('nobody')
    await expect(found).toHaveCount(0)
})
