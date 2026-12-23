import { createQueryClient } from '@tinycld/core/client/internal/lib/query-client'

/**
 * The client of the screens above the sign-in, and of each answer that is the same for all visitors. It never holds the
 * answer of a route for a signed-in user.
 */
export const publicQueryClient = createQueryClient()
