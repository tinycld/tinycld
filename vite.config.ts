import tailwindcss from '@tailwindcss/vite'
import { one } from 'one/vite'
import { uniwind } from 'uniwind/vite'
import type { UserConfig } from 'vite'

// `ferrobase build` does not read this file. One reads it when it writes the native projects.
export default {
    plugins: [
        tailwindcss(),
        uniwind({ cssEntryFile: './global.css', dtsFile: './uniwind-types.d.ts' }),
        one({
            web: { defaultRenderMode: 'spa' },
            // The same name as `ferrobase.nativeAppName` of package.json: the binary starts the component of that name.
            native: { app: { name: 'TinyCld' } },
        }),
    ],
} satisfies UserConfig
