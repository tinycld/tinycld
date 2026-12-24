import type { AppThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { plainMimeType } from '@tinycld/core/shared/internal/lib/mime-type'
import {
    File,
    FileArchive,
    FileCode,
    FileSpreadsheet,
    FileText,
    Film,
    Folder,
    Image,
    type LucideIcon,
    Music,
    Palette,
    Presentation,
} from 'lucide-react-native'

export interface FileIconConfig {
    icon: LucideIcon
    /** For `useThemeColor`. */
    color: AppThemeColor
}

const ICONS = {
    folder: { icon: Folder, color: 'muted-foreground' },
    document: { icon: FileText, color: 'info' },
    spreadsheet: { icon: FileSpreadsheet, color: 'success' },
    pdf: { icon: FileText, color: 'danger' },
    image: { icon: Image, color: 'warning' },
    presentation: { icon: Presentation, color: 'warning' },
    drawing: { icon: Palette, color: 'danger' },
    video: { icon: Film, color: 'danger' },
    audio: { icon: Music, color: 'info' },
    archive: { icon: FileArchive, color: 'muted-foreground' },
    code: { icon: FileCode, color: 'muted-foreground' },
    unknown: { icon: File, color: 'muted-foreground' },
} satisfies Record<string, FileIconConfig>

export type FileCategory = keyof typeof ICONS

export function mimeTypeToCategory(mimeType: string, isFolder = false): FileCategory {
    if (isFolder) return 'folder'
    if (mimeType === 'application/pdf') return 'pdf'
    if (mimeType.startsWith('image/')) return 'image'
    if (mimeType.startsWith('video/')) return 'video'
    if (mimeType.startsWith('audio/')) return 'audio'
    // Before `document`: the types of Office all have `officedocument` in their name
    if (/spreadsheet|excel|text\/csv/.test(mimeType)) return 'spreadsheet'
    if (/presentation|powerpoint/.test(mimeType)) return 'presentation'
    if (/drawing/.test(mimeType)) return 'drawing'
    if (/document|word|text\/plain/.test(mimeType)) return 'document'
    if (/zip|gzip|tar|compressed/.test(mimeType)) return 'archive'
    if (/text\/javascript|application\/json|text\/html|text\/css/.test(mimeType)) return 'code'
    return 'unknown'
}

export const getFileIcon = (category: FileCategory): FileIconConfig => ICONS[category]

export const getFileIconForMime = (mimeType: string): FileIconConfig =>
    getFileIcon(mimeTypeToCategory(plainMimeType(mimeType)))
