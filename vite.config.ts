import tailwindcss from '@tailwindcss/vite'
import { one } from 'one/vite'
import { uniwind } from 'uniwind/vite'
import type { UserConfig } from 'vite'

// The runtime version of a binary is the fingerprint of the app, and the fingerprint hashes the text of this file.
// So the value comes from the environment. `scripts/native-debug.mjs` sets it.
const runtimeVersion = process.env.TINYCLD_RUNTIME_VERSION ?? 'unset'

// The push service of Apple that gives this binary its token. `development` is for a build from Xcode on an own phone and
// for the simulator. The app cannot read it, and tells the server `sandbox` from a development bundle, else `production`
// (`packages/core/client/internal/lib/notify/device-options.ts`). So a release bundle in such a binary gets no push.
const apsEnvironment =
    process.env.TINYCLD_APS_ENVIRONMENT === 'development' ? 'development' : 'production'

// `ferrobase build` does not read this file. One reads it when it writes the native projects.
export default {
    plugins: [
        tailwindcss(),
        uniwind({ cssEntryFile: './global.css', dtsFile: './uniwind-types.d.ts' }),
        one({
            web: { defaultRenderMode: 'spa' },
            native: {
                app: {
                    // The same name as `ferrobase.nativeAppName` of package.json: the binary starts the component of
                    // that name.
                    name: 'TinyCld',
                    // The version in the stores. It is not the version of package.json: a release of the project must
                    // not change what the stores show.
                    version: '3.3.0',
                    scheme: 'tinycld',
                    // Without this key, One locks a phone to portrait.
                    orientation: 'default',
                    userInterfaceStyle: 'automatic',
                    // The corners of the image are transparent, and a store icon cannot be. The color is that of the
                    // image.
                    icon: { source: './assets/app-icon.png', backgroundColor: '#081226' },
                    splash: {
                        source: './assets/app-splash.png',
                        backgroundColor: '#445E82',
                        width: 200,
                        resizeMode: 'contain',
                    },
                    imagePicker: { camera: 'Allow TinyCld to access your camera' },
                    photoLibrary: {
                        readWrite: 'Allow TinyCld to access your photos so you can upload them.',
                        addOnly: 'Allow TinyCld to save downloaded images to your Photos library.',
                    },
                    // Without `push`, the Android binary has no push code.
                    notifications: { push: true, apsEnvironment },
                    updates: { runtimeVersion },
                    ios: {
                        bundleId: 'org.tinycld.app',
                        tablet: true,
                        usesNonExemptEncryption: false,
                        associatedDomains: ['applinks:demo.tinycld.org'],
                    },
                    android: {
                        applicationId: 'org.tinycld.app',
                        appLinks: [
                            { host: 'demo.tinycld.org', pathPrefix: '/demo' },
                            // The links of a mail, which `packages/core/client/internal/lib/link-token.ts` opens
                            { host: 'demo.tinycld.org', pathPrefix: '/a/accept-invite' },
                            { host: 'demo.tinycld.org', pathPrefix: '/a/reset-password' },
                            { host: 'demo.tinycld.org', pathPrefix: '/a/setup' },
                            { host: 'demo.tinycld.org', pathPrefix: '/a/verify-email' },
                            { host: 'demo.tinycld.org', pathPrefix: '/a/confirm-email' },
                        ],
                        permissions: ['RECORD_AUDIO'],
                    },
                },
            },
        }),
    ],
} satisfies UserConfig
