import { UserError } from '@tinycld/core/client/lib/user-error'

/** False until the app has a print dialog for HTML on a device: One prints only a PDF file (G21). Hide the button then. */
export const canPrintHtml: boolean = false

export async function printHtml(_page: string): Promise<void> {
    throw new UserError('Printing is not available on this device yet')
}
