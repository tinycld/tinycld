/** `due_date` and `dueDate` as "Due date". */
export function fieldLabel(field: string): string {
    const words = field
        .replaceAll('_', ' ')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .toLowerCase()
    return words.charAt(0).toUpperCase() + words.slice(1)
}
