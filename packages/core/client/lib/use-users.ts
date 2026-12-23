import { useFerrobaseCollection } from '@ferrobase/client/react'
import appUsers from '@tinycld/core/schema/users'

/**
 * The collection `users`, with the avatar fields and the metadata. Always this one and never `ferrobaseSchema.users`: that
 * handle does not have the fields of the app, and a second handle takes the collection away from the first one.
 *
 * A field that the user may not read is not in the row: a guest gets no avatar of another user. It works only below
 * `DataProvider`.
 */
export const useUsers = () => useFerrobaseCollection({ collection: appUsers.users })
