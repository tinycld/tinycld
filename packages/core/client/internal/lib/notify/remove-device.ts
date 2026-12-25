import type { Auth } from '@ferrobase/client/auth'

const isNotFound = (error: unknown) => (error as { code?: string }).code === 'not_found'

/** Removes the row of a phone from the server. A row that is gone already is no error. */
export async function removeRow(auth: Auth, id: string): Promise<void> {
    try {
        await auth.push.removeDevice(id)
    } catch (error) {
        if (!isNotFound(error)) throw error
    }
}
