// The limits of the files of a web form, and their texts. The page checks them before the upload, and the server with
// each upload and submit.
import { matchesAccept } from '@tinycld/core/shared/internal/lib/web-forms/accept'
import type { FormDefinition } from '@tinycld/core/shared/lib/forms/definition'

export const MB = 1024 * 1024
const DEFAULT_MAX_FILE_MB = 10

/** The largest file of a field. No file is larger than all files of one submission together. */
export const fieldLimitMb = (field: { maxSizeMb?: number }, maxUploadMb: number) =>
    Math.min(field.maxSizeMb ?? DEFAULT_MAX_FILE_MB, maxUploadMb)

export const EMPTY_FILE_TEXT = 'This file is empty.'
export const wrongTypeText = (name: string) => `${name} is not an accepted type`
export const fileTooLargeText = (name: string, limitMb: number) =>
    `${name} is larger than ${limitMb} MB`
export const filesTooLargeText = (maxUploadMb: number) =>
    `The files together are larger than ${maxUploadMb} MB`

export interface PendingFileInfo {
    name: string
    type: string
    size: number
}

export interface FileLimitIssue {
    path: [string]
    message: string
}

function idsOf(raw: unknown): string[] {
    if (Array.isArray(raw)) return raw.map(String)
    return raw ? [String(raw)] : []
}

/**
 * The checks the server makes on uploads, made before upload so a visitor
 * hears about a file that is too large or of the wrong type at once. The
 * submission cap is flagged on the last file field that holds files.
 */
export function fileLimitIssues(
    def: FormDefinition,
    values: Record<string, unknown>,
    files: Record<string, PendingFileInfo>,
    maxUploadMb: number
): FileLimitIssue[] {
    const issues: FileLimitIssue[] = []
    let total = 0
    let lastWithFiles: string | null = null
    for (const field of def.fields) {
        if (field.kind !== 'file') continue
        const picked = idsOf(values[field.key])
            .map(id => files[id])
            .filter(f => f !== undefined)
        if (picked.length > 0) lastWithFiles = field.key
        const limit = fieldLimitMb(field, maxUploadMb)
        for (const f of picked) {
            total += f.size
            if (f.size === 0) {
                issues.push({ path: [field.key], message: EMPTY_FILE_TEXT })
                break
            }
            if (!matchesAccept(field.accept, f.name, f.type)) {
                issues.push({ path: [field.key], message: wrongTypeText(f.name) })
                break
            }
            if (f.size > limit * MB) {
                issues.push({ path: [field.key], message: fileTooLargeText(f.name, limit) })
                break
            }
        }
    }
    if (issues.length === 0 && lastWithFiles && total > maxUploadMb * MB)
        issues.push({ path: [lastWithFiles], message: filesTooLargeText(maxUploadMb) })
    return issues
}
