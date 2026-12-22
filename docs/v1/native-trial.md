# Trial of the native libraries

One native debug binary for each platform, with the libraries that `native-modules.md` keeps. A temporary screen used each library. The screen is not in the repo.

- **Date:** 2026-12-21. **Ferrobase commit:** `9d72e487`, the first pin, but for a cell that names another one. **One:** 2.24.0. **React Native:** 0.88.0.
- **iOS:** simulator iPhone 17 Pro Max, iOS 26.5. **Android:** emulator with API 37, arm64, 16 KB pages.
- **Bundle columns:** `ferrobase build` and `ferrobase build-native` with one import of the full library (`import * as`), one library at a time.
- **Run columns:** the bundle of `ferrobase dev`. A row says so when a release bundle gave another result.
- **Not run:** a real phone, a release binary, the push service.

## The binary

`node scripts/native-debug.mjs <ios|android>` built, installed and started the app on both platforms. The shell shows, and a change of its text shows with no new build.

- **Not run:** the last step of the script for Android in its present form, `adb -s <device> shell am start`. The emulator had too little storage for `adb install`, so the script stopped there, and the APK was installed by hand. `--device` has unit tests only.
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
| `@react-navigation/native` 8.0.0-alpha.51 | works | works | works | works: `useIsFocused()` in a route reads the state of One, so that part is one copy. Nothing else was run | works: the same |
| `Stack` of One (`@react-navigation/native-stack` and `elements`) | works | works | works | **fails:** `native component 'RNCSafeAreaProvider' is not registered` (G42). Works with the interim of "Safe area": header, push, second screen | **fails:** `Can't find ViewManager 'RNCSafeAreaProvider'` (G42). Works with the interim, the same |
| `Tabs` of One (`@react-navigation/bottom-tabs`) | works | works | works | **fails:** the same error. Works with the interim: tab bar and change of tab | **fails:** the same error. Works with the interim, the same |
| `react-native-web` 0.21.4 | works | works | works | not run: for web only | not run: for web only |
| `@shopify/flash-list` (fork) | works | works | works | works: rows and scroll | works: rows and scroll |
| `@op-engineering/op-sqlite` 18.2.5 | works | works | works | works: SQLite 3.53.4 | works: SQLite 3.53.4 |
| `react-native-keychain` 11.0.0 | works | works | works | works: write, read, delete | works: write, read, delete |
| `@ferrobase/client/auth/native` | not run: for native only | works | works | not run: no sign-in yet | not run: no sign-in yet |
| `react-native-nitro-image`, `react-native-nitro-web-image` 0.15.2 | fails: `Could not resolve 'react-native/Libraries/NativeComponent/NativeComponentRegistry'`. For native only: web uses `<img>` | works | works | works: see "Images" | works, but `loadImage` refuses an animated image: see "Images" |
| `react-native-external-keyboard` 2.0.2 | works | works | works | not run: needs a hand. The view shows. No tool here sends a hardware key to the simulator | works: key down, key up and Ctrl |
| `react-native-worklets` 0.14.1, `react-native-reanimated` 4.8.1 | works | works | works | works: a worklet of the app gives its value, a view turns, and `withTiming` moves a view to its end value | works: `withTiming` moves a view to its end value |
| `react-native-gesture-handler` 3.5.0 | works | works | works | works with `runOnJS(true)`: see "Gestures". **fails** with a callback on the UI thread: `[Worklets] Tried to synchronously call a Remote Function` (G43) | the same. The release bundle gives the same error |
| `react-native-drax` (fork) | works | works | works | **fails:** `[Reanimated] Passed handlers that are not worklets` (G43) | **fails:** the same |
| `react-native-marked` 8.3.2 | works | works | works | **fails:** `property is not configurable` (G41) | **fails:** the same |
| `FlatList` of `react-native` 0.88.0 | works | works | works | **fails:** `property is not configurable` (G41), also in a release bundle | **fails:** the same, also in a release bundle |
| `react-native-safe-area-context`, not listed in `package.json` | works | works | works | **fails:** `native component 'RNCSafeAreaProvider' is not registered` (G42). The hook of `one` works | **fails:** `Can't find ViewManager 'RNCSafeAreaProvider'` (G42). The hook of `one` works |
| `@gluestack-ui/core` 5.0.15, `@gluestack-ui/utils` 5.0.6 | works since `4f345674` (G37): the button builds and shows. Others: not run | works | works | works: button. Others: not run | works: button. Others: not run |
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

`node_modules` has one copy of `react-native-safe-area-context`, and One has its own copy inside. They are two contexts. One removes the native code of the npm copy from the binary. `useSafeAreaInsets` of the npm package throws `No safe area value available`. In your code, import from `one`.

These packages import the npm copy: `@react-navigation/elements`, `@react-navigation/native-stack`, `@react-navigation/bottom-tabs`, `react-native-screens/reanimated` and the toast of `@gluestack-ui/core`. So `Stack` and `Tabs` of One fail (G42).

**Interim, proved with `Stack` and `Tabs` on iOS and Android in development bundles.** Put the insets of One in the context of the npm package, above the navigator:

```tsx
import { Stack, useSafeAreaInsets } from 'one'
import { SafeAreaInsetsContext } from 'react-native-safe-area-context'

export default function Layout() {
    const insets = useSafeAreaInsets()
    return (
        <SafeAreaInsetsContext.Provider value={insets}>
            <Stack />
        </SafeAreaInsetsContext.Provider>
    )
}
```

- `SafeAreaProviderCompat` of `@react-navigation/elements` finds the insets, so it draws a usual `View` and not the native provider. The interim uses only the JS of the npm package.
- Do not add `react-native-safe-area-context` to `package.json`: One then links its native code, and the binary changes. That way was not tried.
- The app does not use the interim now, because its shell has no `Stack` or `Tabs`. Remove it when G42 closes.
- The web build accepts this layout. It was not run on web. The toast was not run.

## Gestures

A pan gesture with `runOnJS(true)` that sets a shared value from JS, as a sheet or a drawer needs. A script made the swipes. A frame callback counted the frames on the UI thread and the frames in which the view moved. This is a development bundle on a simulator and an emulator.

| JS thread | Swipe | iOS: moved in | Android: moved in | Longest stop, iOS / Android |
|---|---|---|---|---|
| free | 0.6 s | 33 of 42 frames | 15 of 37 frames | 1 / 1 frame |
| free | 1.5 s | 91 of 96 frames | 43 of 91 frames | 5 / 6 frames |
| busy: 60 ms of each 100 ms | 0.6 s | 21 of 42 frames | 17 of 34 frames | 6 / 6 frames |
| busy: 60 ms of each 100 ms | 1.5 s | 52 of 93 frames | 62 of 91 frames | 3 / 3 frames |

- The view follows the finger to the end on both platforms, and no error shows. The UI thread kept 16.7 ms for each frame, but for one run on Android (busy, 0.6 s) with a frame of 50 ms.
- On Android with a free JS thread, the gesture gave only 17 and 44 updates. An earlier swipe of 0.6 s gave 36 updates and moved the view in 34 of 36 frames. So the swipe tool can be a part of the difference.
- It is not known if this is sufficient for a sheet or a drawer. No person looked at the movement, and no real phone was used.
