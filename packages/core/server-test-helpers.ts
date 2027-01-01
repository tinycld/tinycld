// The helpers of a server test, for the `server/*.test.ts` files of each package. Only Vitest loads this file.
// See "Server test of a package" in CONVERSION.md.

export {
    type Client,
    denied,
    insert,
    remove,
    rows,
    type SignedInClient,
    taken,
    testClients,
    unseen,
    update,
} from '@tinycld/core/server/internal/schema-client'
export { makeFeatureApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
export {
    settleJobs,
    startCoreServer,
    startWithJobs,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
