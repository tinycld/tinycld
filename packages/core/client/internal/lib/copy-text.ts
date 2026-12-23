import { UserError } from '@tinycld/core/client/lib/user-error'
import { One } from 'one'

/**
 * Puts a text on the clipboard. It rejects with a text for the user when the browser refuses it: a page with no HTTPS has
 * no clipboard. `One.Clipboard.setString` alone gives `false` then, which is easy to miss.
 */
export async function copyText(text: string): Promise<void> {
    if (await One.Clipboard.setString(text)) return
    throw new UserError('The text was not copied. Select it and copy it yourself.')
}
