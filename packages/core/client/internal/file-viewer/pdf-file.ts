import { showLoadedFile } from '@tinycld/core/client/internal/lib/device-file'
import { whileOpen } from '@tinycld/core/client/internal/lib/while-open'
import { currentDb } from '@tinycld/core/client/lib/data'

/** A PDF that the app cannot show on a device: bytes, or an address that is not of a server or of the device. */
export class PdfNotOnDevice extends Error {}

const LOCAL = /^file:/i
const OF_A_SERVER = /^https?:\/\//i

/**
 * For the viewer of a device, which gets a file of the device only, and never an address of a server. `show` gets that
 * file. A copy of an address stays until `signal` aborts or the session ends, and then `show` gets nothing more.
 *
 * It ends at the abort. A failure of the load rejects.
 */
export async function showPdfFile(
    file: string | Blob,
    signal: AbortSignal,
    show: (uri: string) => void
): Promise<void> {
    if (typeof file === 'string' && LOCAL.test(file)) {
        show(file)
        return
    }
    if (typeof file !== 'string' || !OF_A_SERVER.test(file)) throw new PdfNotOnDevice()
    await whileOpen(currentDb(), signal, cut =>
        showLoadedFile(
            () => Promise.resolve(file),
            'pdf',
            cut,
            uri => {
                if (!cut.aborted) show(uri)
            }
        )
    )
}
