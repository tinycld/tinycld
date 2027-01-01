// One row of `core/settings`: the settings screens with a value of their own read and write it here.
import { newId } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { and, eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { logFailure } from '@tinycld/core/client/lib/errors'
import schema from '@tinycld/core/schema'

export interface SettingName {
    app: string
    name: string
}

const useSettings = () => usePackage('core').collection(schema.settings)

/** `row` is undefined until somebody sets the first value. */
export function useSettingRow({ app, name }: SettingName) {
    const settings = useSettings()
    const {
        data,
        isReady,
        isLoadingError,
        isCrashed,
        collection: query,
    } = useLiveQuery({
        queryKey: ['setting-row', app, name],
        query: q =>
            q.from({ row: settings }).where(({ row }) => and(eq(row.app, app), eq(row.name, name))),
    })
    const reload = async (): Promise<void> => {
        try {
            await reloadQuery(settings, query)
        } catch (error) {
            logFailure('core.setting-row', error)
        }
    }
    return { row: data?.[0], isReady, isError: isLoadingError || isCrashed, reload }
}

/**
 * The write of the value, for the `mutationFn` of a mutation. It makes the row when `rowId` is undefined. Another person
 * can make it at the same moment, and the server then refuses with `conflict`.
 */
export function useSettingWrite({ app, name }: SettingName) {
    const settings = useSettings()
    return (rowId: string | undefined, value: number | string) =>
        rowId === undefined
            ? settings.insert({ id: newId(), app, name, value })
            : settings.update(rowId, draft => {
                  draft.value = value
              })
}
