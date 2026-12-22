# Trial of the native libraries

One native debug binary for each platform, with the libraries that `native-modules.md` keeps. A temporary screen used each library. The screen is not in the repo.

- **Date:** 2026-12-21. **Ferrobase commit:** `9d72e487`. **One:** 2.24.0. **React Native:** 0.88.0.
- **iOS:** simulator iPhone 17 Pro Max, iOS 26.5. **Android:** emulator with API 37, arm64, 16 KB pages.
- **Bundle columns:** `ferrobase build` and `ferrobase build-native` with one import of the full library (`import * as`), one library at a time.
- **Run columns:** the bundle of `ferrobase dev`. A row says so when a release bundle gave another result.
- **Not run:** a real phone, a release binary, the push service.

## The binary

`node scripts/native-debug.mjs <ios|android>` built, installed and started the app on both platforms. The shell shows, and a change of its text shows with no new build.

- **Order of the commands:** stop `ferrobase dev` before a native build, and start it again after the build. The native build writes files into the app directory, and `ferrobase dev` shows an error screen that cannot be closed (G40).
- **The shell needs its own background and safe area.** The start route draws no background, so on Android the launch image stays visible behind the text. On both platforms, the status bar covers the text. The shell of core must draw both.
- One shows a warning in development: `The ONE_SERVER_URL environment variable is not set`. One uses the address of the development server in its place.
- Android 17 asks for access to nearby devices at the first start. The debug binary works without it on the emulator.

## Libraries

| Library | Web bundle | iOS bundle | Android bundle | iOS run | Android run |
|---|---|---|---|---|---|
| `yjs` 13.6.33, `y-protocols` 1.0.7, `lib0` 0.2.119 | works | works | works | works | works |
| `react-native-svg` 15.16.2, `lucide-react-native` 1.52.0 | works | works | works | works | works |
| `uniwind` 1.14.0 | works | works | works | works | works |
| `react-native-webview` 14.0.1 | works | works | works | works: shows HTML, and a message from the page arrives | works: the same |
| `react-native-screens` 4.30.1 | works | works | works | works: `Screen` and `FullWindowOverlay` | works: `Screen`. `FullWindowOverlay` is for iOS only: Android shows a warning and a usual view |
| `@react-navigation/native` 8.0.0-alpha.51 | works | works | works | works: one copy, shared with One | works: the same |
| `@shopify/flash-list` (fork) | works | works | works | works: rows and scroll | works: rows and scroll |
| `@op-engineering/op-sqlite` 18.2.5 | works | works | works | works: SQLite 3.53.4 | works: SQLite 3.53.4 |
| `react-native-keychain` 11.0.0 | works | works | works | works: write, read, delete | works: write, read, delete |
| `@ferrobase/client/auth/native` | not run: for native only | works | works | not run: no sign-in yet | not run: no sign-in yet |
| `react-native-nitro-image`, `react-native-nitro-web-image` 0.15.2 | fails: `Could not resolve 'react-native/Libraries/NativeComponent/NativeComponentRegistry'`. For native only: web uses `<img>` | works | works | works: see "Images" | works, but `loadImage` refuses an animated image: see "Images" |
| `react-native-external-keyboard` 2.0.2 | works | works | works | not run: needs a hand. The view shows. No tool here sends a hardware key to the simulator | works: key down, key up and Ctrl |
| `react-native-worklets` 0.14.1, `react-native-reanimated` 4.8.1 | works | works | works | works: a worklet of the app gives its value, and a view turns | not run alone. Reanimated starts, and its event handler runs until the error of G43 |
| `react-native-gesture-handler` 3.5.0 | works | works | works | works with `runOnJS(true)`. **fails** with a callback on the UI thread: `[Worklets] Tried to synchronously call a Remote Function` (G43) | the same. The release bundle gives the same error |
| `react-native-drax` (fork) | works | works | works | **fails:** `[Reanimated] Passed handlers that are not worklets` (G43) | **fails:** the same |
| `react-native-marked` 8.3.2 | works | works | works | **fails:** `property is not configurable` (G41) | **fails:** the same |
| `FlatList` of `react-native` 0.88.0 | works | works | works | **fails:** `property is not configurable` (G41), also in a release bundle | **fails:** the same, also in a release bundle |
| `react-native-safe-area-context`, not listed in `package.json` | works | works | works | **fails:** `native component 'RNCSafeAreaProvider' is not registered` (G42). The hook of `one` works | **fails:** `Can't find ViewManager 'RNCSafeAreaProvider'` (G42). The hook of `one` works |
| `@gluestack-ui/core` 5.0.15, `@gluestack-ui/utils` 5.0.6 | **fails:** `Could not resolve './withStyleContext'` (G37) | works | works | works: button. Others: not run | works: button. Others: not run |
| `@sentry/react-native` 8.34.0 | works | **fails** with the full library: `async generators are unsupported` (G39). Works with `init` and `addBreadcrumb` only | the same | **fails** in development: `async generators are unsupported`, and the app does not start. Works in a release bundle: native device data and a breadcrumb in the event | the same |
| `react-native-blob-util` 0.25.1 | works | **fails:** ``fs.js:59:22: Expected `,` or `)` but found `:` `` (G38) | **fails:** the same | not run: no bundle | not run: no bundle |
| `react-native-pdf` 7.0.5 | fails: `Flow is not supported`. For native only | **fails:** by `react-native-blob-util` (G38) | **fails:** the same | not run: no bundle | not run: no bundle |

The run in a release bundle used the debug binary with the output of `build-native --plain-js` from a local file server.

## Crypto on a device

`yjs` makes random client ids, an update and an awareness message on both platforms. `globalThis.crypto` is an object, and `getRandomValues` is a function. `globalThis.crypto.subtle` is also an object: One adds `subtle` with `digest` only (`src/platform/crypto/digest.ts`). So a check for `crypto.subtle` does not show that encryption is there.

## Images

- With the same `cacheKey` and another URL, both platforms show the cached image. On iOS the image also stays after a new start.
- iOS: an animated GIF and WebP load with `loadImage` and with the image loader form.
- Android: `loadImage` refuses both, with `Requested Image is not a Bitmap!`. The image loader form shows both, and they move. The image component must use the image loader form for them.

## The web view that moves (G22)

A web view with a text field, in `One.UI.Portal`. The text `abc` is typed, the view moves to another host, and then `xyz` is typed.

| | iOS | Android |
|---|---|---|
| Page loaded again | no | no |
| Text `abc` stays | yes | yes |
| Focus in the page | lost (`blur`, `document.hasFocus()` is false) | lost, the same |
| Keyboard | closes | stays open, but its text goes nowhere |
| `xyz` arrives | no | no |

G22 stays open. A possible interim: 50 ms after the move, call `requestFocus()` of the web view, and `blur()` and `focus()` of the field in the page. With it, `xyz` arrives on both platforms, and the caret stays at the end of the text. The test had one plain text field, not the editor.

## Safe area

`node_modules` has one copy of `react-native-safe-area-context`, and One has its own copy inside. They are two contexts. `useSafeAreaInsets` of the npm package throws `No safe area value available`. Import from `one`. Only the toast of `@gluestack-ui/core` imports the npm package, so do not use that toast before G42.
