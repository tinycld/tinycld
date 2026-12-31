# Native module inventory

This document gives one outcome to each native module that TinyCld uses. The `v1` app has no Expo runtime.

- **tinycld commit:** `d17441cf` (branch `v1`)
- **Ferrobase commit of this document:** `9d72e487`, the first pin. Each Ferrobase path and line number is at this commit. The pin of today is in `ferrobase-version.json`.
- **One version:** 2.24.0, the version that Ferrobase pins (`example/package.json`).
- **Feature repos (local checkouts, `main`):** mail `e6d0063`, drive `0410f6e`, calendar `92d4692`, contacts `84b73d8`, boards `b1ac4f8`, books `1def4cb2`, text `38ec152`, calc `4c0f5c1`, google-takeout-import `45d638a`

**Summary:** 40 modules. `match`: 25. `replace`: 7. `gap`: 3. `drop`: 5. Two more native modules are outside the three sources, and both are `match`.

## Outcomes

- **`match`:** Ferrobase or One supplies the function, or the package has JS only and bundles. The JS calls change when the API of One is different.
- **`replace`:** a library that needs no Expo runtime supplies the function. In six rows it is the library that TinyCld uses today, and the app keeps it. For `expo-image` it is another library. Each one is a dependency of the app.
- **`gap`:** the function needs a new native module in Ferrobase. The row names the gap in `FERROBASE-GAPS.md`.
- **`drop`:** `v1` does not need the module.

## Sources

Run the commands in `bash`. The union of the three sources has **40** names, and the table has 40 rows.

```bash
V1=${V1:?the root of a tinycld clone on v1}; T=${T:?the workspace root of the old stack}
REPOS="$T/mail $T/drive $T/calendar $T/contacts $T/boards $T/books $T/text $T/calc $T/google-takeout-import"
NAMES='^(expo|react-native|@[a-z-]+/react-native)'

# Source 1: package files. 36 names.
source1() {
    { for d in $V1 $V1/core $REPOS; do
          jq -r '(.dependencies // {}) + (.peerDependencies // {}) | keys[]' $d/package.json
      done
      jq -r 'keys[]' $V1/core/package-versions.json
    } | grep -E "$NAMES" | sort -u
}

# Source 2: imports, static and dynamic. 30 names.
source2() {
    rg -oN --no-filename "(from|import\()\s*['\"](expo[a-z-]*|react-native-[a-z-]+|@[a-z-]+/react-native[a-z-]*)" \
        --glob '*.ts' --glob '*.tsx' --glob '!node_modules' $V1 $REPOS | sed -E "s/.*['\"]//" | sort -u
}

# Source 3: the plugins of app.json, modules/ and plugins/. 10 names.
source3() {
    { jq -r '.expo.plugins[] | if type == "array" then .[0] else . end' $V1/app.json
      ls $V1/modules; ls $V1/plugins | grep '^with-'
    } | sed -E 's#^\./plugins/##; s#\.cjs$##; s#/expo$##' | sort -u
}

source1 | wc -l; source2 | wc -l; source3 | wc -l
{ source1; source2; source3; } | sort -u | wc -l
```

- Source 1 does not read `devDependencies`. Thus `expo-atlas` (a bundle report tool of Metro) is not in the table.
- Source 2 adds `expo-modules-core`. Source 3 adds `app-updater`, `editor-webview` and `with-app-updater`.
- `app.config.ts` has no `plugins` list of its own. It takes the list of `app.json`.

## What Ferrobase supplies today

- **There is no app scaffold yet.** The scaffold is sub-project 7 (`docs/specs/2026-12-10-native-dev-5e-design.md:494`). The nearest thing is the native test app, `e2e-native/fixture/package.json`.
- **The native set of the test app:** `one` 2.24.0, `react-native` 0.88.0, `react-native-gesture-handler` 3.5.0, `react-native-reanimated` ~4.8.1, `react-native-worklets` ~0.14.1, `react-native-screens` ~4.30.0, `react-native-keychain` 11.0.0, `@op-engineering/op-sqlite` 18.2.5.
- **One brings its own native code.** The modules are members of the `One` object, for example `One.Clipboard`. Ferrobase has no port of them: its repo has no Swift or Kotlin module, only test stubs in `tools/ota-patch-check/`. It carries one patch of One, for updates (`crates/ferrobase/src/ota/one-2.24.0.patch`).
- **One also links** `react-native-nitro-modules`, `react-native-nitro-image`, `react-native-nitro-web-image` and `op-sqlite` (`react-native-config.cjs` of One, `bundledNativePackages`).
- **An app can add a React Native library.** The test app links its libraries through `react-native.config.cjs`. A package names its libraries in `nativeModules` of its manifest, and the app must list each one in its `package.json` (`README.md:2141`).
- **A native module changes the fingerprint of the binary.** A change of the set thus needs a new store binary (`docs/specs/2026-11-30-ferrobase-design.md:453`).
- **Expo modules do not work,** because the native projects of One have no Expo (`docs/specs/2026-11-30-ferrobase-design.md:609`).

## Where the evidence comes from

- **"One":** the installed package `one` 2.24.0, in `example/node_modules/one` of the Ferrobase repository. A path such as `src/platform/share/` is in that package. The fact is from the source, for iOS and Android. No TinyCld code ran on it.
- **"Ferrobase":** a file at the commit above.
- **"npm":** the installed package in `node_modules` of the workspace root of the old stack. The check looks for native directories, a podspec, `codegenConfig` and imports of Expo.
- **"Spike":** `spike/answers2/` in Ferrobase. The spike made native bundles with the library. It did not run the library on a device.

## Modules

`Files` is the number of source files that import the module, without test files. It includes the feature repos.

| Module | Used for | Files | Ferrobase or One match | Outcome | Evidence |
|---|---|---|---|---|---|
| `@sentry/react-native` | Error reports and breadcrumbs, web and native | 2: `core/lib/sentry.ts`, `core/lib/install-fatal-rollback.ts` | None for app errors. Ferrobase sends only server errors to Sentry (`README.md:3622`). | `replace` | Keep `@sentry/react-native`. npm: its peers `expo`, `expo-router` and `expo-updates` are optional. Spike: 8.37.0 bundles (`Q2-one-node-modules-patches.md:50`). The Expo plugin in `app.json` goes. Readable native stack traces need G23. |
| `app-updater` | Local module: updates of the app bundle, one bundle for each server, rollback after a crash | 8: `core/lib/use-app-updates.ts` and 7 more in `core/`. On `v1`: `packages/core/client/internal/lib/app-updates.native.ts` | `@ferrobase/client/updates` on `One.Updates` | `match` | Used on `v1`: see "The updates of the app" in `native-trial.md`. Ferrobase: `client/src/updates.native.ts`; `README.md:793` (the app runs the update that its server names); `docs/specs/2026-12-07-build-5c-ota-design.md:74` (a failed update is skipped). The report of a failed update to the server is missing, and `v1` does not need it: G24. |
| `editor-webview` | Local module: a web view that keeps the editor page when the page moves to another place on the screen | 1: `core/lib/editor/use-webview-editor.tsx` | `react-native-webview` in `One.UI.Portal`, which moves a native view to a named host. The page stays, and the keyboard focus does not. | `gap` | G22. The module needs Expo (`modules/editor-webview/index.ts:1`), so `v1` does not use it. The editor of `v1` gives the focus back from JS after a move (`packages/core/client/internal/lib/editor/native-host/`). `native-trial.md` has the trial of the editor. |
| `expo` | The Expo runtime, `requireNativeModule`, the config type | 2: `modules/app-updater/index.ts`, `app.config.ts` | None necessary | `drop` | The two importers go: `app-updater` has a match, and `app.config.ts` is Expo config. The native projects of One have no Expo (Ferrobase design, line 609). |
| `expo-application` | The build number on the About screen | 1: the old About screen. On `v1`: `packages/core/client/internal/lib/app-binary.native.ts` | `One.AppInfo.build` | `match` | One: `src/platform/app-info/types.ts` has `version`, `build` and `applicationId`. |
| `expo-clipboard` | Copy and paste of text | 17: core 7, boards 4, books 2, mail 2, calc 1, calendar 1 | `One.Clipboard` | `match` | One: `src/platform/clipboard/index.native.ts:29,38` has `getString` and `setString`. |
| `expo-constants` | App name and version, simulator check, async route setting | 4: `lib/app-config.ts`, the old About screen (`v1` shows the version of the package `core`), `use-report-issue.ts`, `route-prefetch.ts` | `One.AppInfo` and `One.Device` | `match` | One: `src/platform/app-info/types.ts`; `isSimulator` in `src/platform/specs/OneDevice.nitro.ts:8`. The app name becomes a constant. The async route setting is Expo config and goes. |
| `expo-crypto` | SHA-256 of the sign-in verifier | 1: `core/lib/native-auth.ts` | `One.Crypto.digestString` | `match` | One: `src/platform/crypto/types.ts` has SHA-256 with `base64` output; `src/platform/crypto/index.native.ts:91`. |
| `expo-dev-client` | The debug binary for development | 0 (plugin in `app.json`) | `ferrobase dev --native` | `drop` | Ferrobase serves a stock React Native debug binary, and an Expo dev client is out of its scope (`docs/specs/2026-12-10-native-dev-5e-design.md:12,32`). |
| `expo-document-picker` | Selection of files | 5: `core/file-viewer/use-pick-files.tsx`, and 1 each in books, drive, google-takeout-import, text | `One.DocumentPicker` | `match` | One: `src/platform/document-picker/types.ts` has the options `type` and `multiple`, and the result has `uri`, `name`, `mimeType` and `size`. |
| `expo-file-system` | Files and directories in the cache, SHA-256 of a file, download, upload from disk with progress | 14: core 6, books 2, drive 2, google-takeout-import 2, boards 1, calc 1 | `One.FileSystem` for all functions except the upload | `gap` | G20. One: `src/platform/file-system/classes.native.ts` has `File`, `Directory`, `Paths`, handles, `digest` and `writableStream`, but no upload and no download call. **Download:** use `fetch` of One, which gives the response in chunks (`src/platform/specs/OneFetch.nitro.ts`, `onChunk`), and `writableStream`. **Upload:** TinyCld uploads from disk with progress (`core/lib/native-upload.native.ts:161`). The `fetch` of One has no upload progress, and on iOS it builds the full request body in memory (`ios/Nitro/HybridOneFetch.swift:165`). `XMLHttpRequest` of React Native has upload progress, but on iOS it also collects the full form body in memory (npm: `react-native` 0.88.1, `Libraries/Network/RCTNetworking.mm:46,85`). A large file can thus use too much memory. |
| `expo-haptics` | Touch feedback for drag and drop | 1: `core/lib/haptics.ts` | `One.Haptics` | `match` | One: `src/platform/haptics/types.ts` has `selection`, `impact` and `notification`. |
| `expo-image` | Thumbnails, avatars and logos, with a disk cache and a stable cache key | 7: core 3, books 2, boards 1, drive 1 | `One.UI.Image` is not sufficient: it takes no cache key (`src/platform/ui/Image.native.tsx` calls `loadImage` with the URL only) | `replace` | Use `react-native-nitro-image` with `react-native-nitro-web-image`, both 0.15.2. **TinyCld writes its own image component on them, with an `<img>` form for web.** The app must list both in its `package.json`. No Expo: the peers are `react`, `react-native` and the Nitro packages, and no file imports Expo. One already links both (`react-native-config.cjs`). Cache: `src/specs/WebImageFactory.nitro.ts` of the web package has `cacheKey`, and says that cached images are read from disk. The native code uses SDWebImage on iOS and Coil on Android, and Coil gets the key for disk and memory (`ImageRequestBuilder+applyOptions.kt:56`). `drive/tinycld/drive/screens/index.tsx:1228` needs the key. Limits: no fade (`core/file-viewer/Thumbnail.tsx:42` has 100 ms), so the component adds it or drops it. On Android, `loadImage` refuses an animated image (`ImageLoader+loadImageAsync.kt`); the image loader form must show it. The package has no SVG decoder. Not run on a device. |
| `expo-image-manipulator` | A smaller avatar or logo before the upload | 1: `core/lib/downscale-image.ts` | `One.ImageManipulator.transform` | `match` | One: `src/platform/specs/OneImageManipulator.nitro.ts` has `resize`, `format` and `quality`, and the result has the width and the height. |
| `expo-image-picker` | Photo library and camera | 1: `core/file-viewer/use-pick-files.tsx` | `One.ImagePicker` | `match` | One: `src/platform/image-picker/index.native.ts:47,62,76` has the library, the camera and the camera permission. The permission text goes in the native app config (`imagePicker.camera`). |
| `expo-linking` | None. It is a peer of `expo-router`. | 0 | None necessary | `drop` | No file imports it. One reads links itself (`getLinking`, `src/index.ts:186`), and the native app config has `scheme` and `associatedDomains`. |
| `expo-modules-core` | The native binding of `editor-webview` | 1: `modules/editor-webview/index.ts` | None necessary | `drop` | Only the local module and a test stub import it. The editor of `v1` does not use Expo. |
| `expo-notifications` | Permission, local and scheduled notifications, push token, tap on a notification | 3: `core/lib/notifications.ts`, `core/lib/expo-push.ts`, `core/lib/use-native-notification-handler.ts` | `One.Notifications`, and the push routes of Ferrobase | `match` | One: `src/platform/specs/OneNotifications.nitro.ts` has `scheduleNotification`, `getDevicePushToken` and `getLastNotificationResponse`; `src/platform/notifications/index.native.ts:416` has the foreground handler. Ferrobase: `client/src/auth/push.ts` has `registerDevice`. The token is an APNs or FCM token, not an Expo token. |
| `expo-print` | Print of an HTML document | 2: `handle-print.native.ts` in calc and in text | `One.Print.printPdf` prints a PDF file only | `gap` | G21. One: `src/platform/specs/OnePrint.nitro.ts` has only `isAvailable` and `printPdf`. TinyCld gives HTML: `Print.printAsync({ html })` (calc line 18, text line 14). |
| `expo-router` | Routes, links and navigation | 343: books 183, core 88, boards 20, drive 12, mail 10, calendar 9, text 8, calc 7, contacts 6 | The file routes of One | `match` | One: `src/index.ts:200-254` exports `Stack`, `Tabs`, `Link`, `Redirect`, `Slot` and the navigation object. This is a design decision (spec, section 3). |
| `expo-screen-orientation` | The side of the camera cut-out in landscape, iOS only | 1: `core/lib/stores/orientation-store.ts` | `One.ScreenOrientation` | `match` | One: `src/platform/screen-orientation/index.native.ts` has `getOrientation` and `addChangeListener`. The values include `landscapeLeft` and `landscapeRight`. |
| `expo-sharing` | The share sheet for a saved file | 4: core 2, boards 1, calc 1 | `One.Share.share` | `match` | One: `src/platform/specs/OneShare.nitro.ts` has an item of type `file`. It has no MIME type, UTI or dialog title. |
| `expo-splash-screen` | The launch screen | 0 (plugin in `app.json`) | `One.LaunchScreen` and `splash` in the native app config | `match` | One: `src/platform/launchScreen/index.native.ts`. The config has the image, width, color and resize mode (`@vxrn/utils`, `src/nativeAppManifest.ts:107`). |
| `expo-web-browser` | The browser sheet for sign-in | 1: `core/lib/native-auth.ts` | `One.Browser.openAuthSession` | `match` | One: `src/platform/browser/index.native.ts:55`. |
| `react-native` | The base of the UI | 1261: books 473, core 424, boards 103, calc 74, mail 59, text 44, drive 38, calendar 34, contacts 7, google-takeout-import 5 | `react-native` 0.88.0 | `match` | Ferrobase: `e2e-native/fixture/package.json`. TinyCld pins 0.88.2: on Android 15 and later, 0.88.0 broke lines on the bounds of the glyphs and measured on the advances, so the last word of a tight label went out of view. |
| `react-native-blob-util` | None. It is a peer of `react-native-pdf`. | 0 | None | `replace` | Keep `react-native-blob-util` with `react-native-pdf`. npm: the peers are `react` and `react-native`, and no file imports Expo. |
| `react-native-drax` | Drag and drop, sortable lists | 12: boards 6, core 3, drive 3 | Bundles as JS | `match` | JS only. npm: the TinyCld fork has no native directory, no podspec and no `codegenConfig`. Its peers `react-native-gesture-handler` and `react-native-reanimated` are in the Ferrobase test app. |
| `react-native-external-keyboard` | Shortcuts from a hardware keyboard, iOS only | 1: `core/lib/shortcuts/provider.native.tsx` | None | `replace` | Keep `react-native-external-keyboard`. npm: the peers are `react` and `react-native`, and no file imports Expo. A search of One for key events (`pressesBegan`, `UIKeyCommand`, `dispatchKeyEvent`) finds no such module. Not verified in a Ferrobase bundle. |
| `react-native-gesture-handler` | Gestures: swipe, sheet, drawer, crop | 14: core 12, boards 1, mail 1 | `react-native-gesture-handler` 3.5.0 | `match` | Ferrobase: `e2e-native/fixture/package.json` and the flow `e2e-native/maestro/gesture.yaml`. TinyCld pins 3.3.0. |
| `react-native-get-random-values` | `crypto.getRandomValues` on native | 2: `lib/polyfill-crypto.ts`, `core/lib/crypto-polyfill.ts` | One installs `getRandomValues` and `randomUUID` at start | `match` | One: `src/polyfills-mobile.ts` calls `installCrypto`, and `src/createApp.native.tsx:4` imports it. The two TinyCld files can go. |
| `react-native-marked` | Markdown in help | 1: `packages/core/client/components/MarkdownRenderer.tsx`, and its parts in `packages/core/client/internal/lib/markdown/` | Bundles as JS | `match` | JS only. npm: no native directory, no podspec, no `codegenConfig`. Its peer `react-native-svg` stays. |
| `react-native-pdf` | The PDF viewer on native | 1: `core/file-viewer/previews/PdfCanvasViewer.native.tsx` | None | `replace` | Keep `react-native-pdf`. npm: it uses PDFKit on iOS and AndroidPdfViewer on Android; the peers have no Expo. One has no PDF view for Android. Not verified in a Ferrobase bundle. |
| `react-native-reanimated` | Animation | 11: core 8, boards 3 | `react-native-reanimated` ~4.8.1 | `match` | Ferrobase: `e2e-native/fixture/package.json`. An app with updates needs 4.8 or later (`README.md:932`). TinyCld pins 4.7.1, so the version goes up. |
| `react-native-safe-area-context` | The safe area of the screen | 4: `core/lib/use-safe-area.ts`, `Providers.tsx`, `MinimalProviders.tsx`, `app/a/connect.tsx` | `useSafeAreaInsets` and `One.UI.SafeArea` | `match` | One: `src/index.ts:153`, `src/safe-area-context/`. One gives its own copy to an app that does not list the package (`src/utils/absorbedPackages.ts`). The Ferrobase build does the same since `9ac16922` (G42). Import from `one`. |
| `react-native-screens` | An overlay above all windows; native navigation | 1: `core/lib/editor/overlay/anchored-overlay-controller.tsx` | `react-native-screens` ~4.30.0 | `match` | Ferrobase: `e2e-native/fixture/package.json` and the screen `app/native-views.tsx`. TinyCld pins 4.30.1. |
| `react-native-svg` | Icons, charts, QR code | 7: core 4, boards 3 | None | `replace` | Keep `react-native-svg`. npm: the peers are `react` and `react-native`. Spike: 15.16.2 bundles (`Q2-one-node-modules-patches.md:50`), and its view config is checked (`Q1-view-config-codegen.md:62`). `lucide-react-native` also needs it. |
| `react-native-web` | React Native components on web | 0 (the build uses it) | `react-native-web` ^0.21.2 | `match` | JS only. Ferrobase: `example/package.json`. It is a web package with no native code, and `v1` needs it on web. |
| `react-native-webview` | Mail bodies and HTML previews | 2: `mail/tinycld/mail/components/EmailBody.tsx`, `core/file-viewer/HtmlSurface.native.tsx` | `One.iOS.WebView` is not sufficient | `replace` | Keep `react-native-webview`. npm: the peers are `react` and `react-native`. Spike: 14.0.1 bundles, and its view config is byte-equal (`Q1-view-config-codegen.md:62`). The web view of One is empty before iOS 26 and does not exist on Android (One, `src/platform/README.md`). |
| `react-native-worklets` | The engine of `react-native-reanimated` | 0 | `react-native-worklets` ~0.14.1 | `match` | Ferrobase: `e2e-native/fixture/package.json`. An app with updates needs 0.14 or later, because 0.13 can crash at a reload on iOS (`README.md:932`). TinyCld pins 0.13.0, so the version goes up. |
| `with-app-updater` | Expo config plugin: it puts `app-updater` into the native projects | 0 (plugin in `app.json`) | The One patch of Ferrobase | `drop` | `expo prebuild` runs the plugin, and `v1` has no such step. The launcher change is in `crates/ferrobase/src/ota/one-2.24.0.patch`. |

## Native modules outside the three sources

The name patterns of the sources do not find these two modules. A check of each direct dependency for native code finds them. `@shopify/flash-list`, `uniwind` and `lucide-react-native` have no native code.

| Module | Used for | Files | Ferrobase or One match | Outcome | Evidence |
|---|---|---|---|---|---|
| `@react-native-async-storage/async-storage` | Saved servers, sign-in data, UI state | 9: `core/lib/store.ts`, `core/lib/auth-storage.ts` and 7 more in `core/` | `One.Storage` for settings and UI state; `secureStorage({ platform: Platform.OS })` of `@ferrobase/client/auth/native` for the sign-in token | `match` | One: `src/platform/storage/index.native.ts:59` has `getItem`, `setItem`, `removeItem` and `getAllKeys` (synchronous). Ferrobase: `README.md:42`. `secureStorage({ platform: Platform.OS })` needs the peer `react-native-keychain` 11.0.0 (`client/package.json`), **a new native dependency of the app**. `One.SecureStore` (`src/platform/secure-store/index.native.ts:77`) also keeps secrets, but the Ferrobase helper does not use it. |
| `@react-native-community/netinfo` | The offline notice | 1: `core/lib/use-connectivity-detector.native.ts` | `One.Network` | `match` | One: `src/platform/network/index.native.ts:47` has `getState` and `addStateListener`. The state has `isConnected` and `isInternetReachable`. |

## Native config

`app.json` also holds native settings that are not modules: the URL scheme, linked domains, permission texts, icon and tablet support. On `v1` they go in the native app config of One (`@vxrn/utils`, `src/nativeAppManifest.ts`). That config has no key for the color of the notification icon. That config has `notifications.push`, which must be on: without it, the Android binary has no push code (One, `android/build.gradle`, `oneNativePushEnabled`).

## For the owner

### Finding

One 2.24.0 supplies its native modules itself. Ferrobase has no ports of them, and it patches One only for updates. Ferrobase also has no app scaffold yet (sub-project 7). The spec said that Ferrobase uses its own built-in ports. The spec is corrected to say this.

### Decided (2026-12-21)

Items 1 and 2 are decided by the plan (delegated by the owner). Item 3 is decided by the owner.

1. **Libraries with no Expo stay app dependencies** of the core app project. Their versions are in the one version-pin file. None becomes a Ferrobase module. If a library fails in a Ferrobase bundle, it gets a gap row at that time.
2. **G24 (the report of a failed update) is not needed for `v1`.** The update part of Ferrobase left it out on purpose, and the Sentry of the app reports start errors. Open it again if a failed update is invisible in practice.
3. **G22:** a trial of `react-native-webview` in `One.UI.Portal` decides if G22 is needed. The trial ran: the page stays, but the keyboard focus does not. G22 stays `open`, and the editor works with an interim until then.

### Trial

`native-trial.md` has the result of each library in one debug binary. Where a row of the table above says "Not verified" or "Not run on a device", the trial is the newer source. G22 stays `open`: the page stays, but it loses the focus, and the editor gives it back from JS.

### Not verified

- The push environment on a real phone. No One function gives it, so two places must agree: `notifications.apsEnvironment` of the binary (`TINYCLD_APS_ENVIRONMENT` in `vite.config.ts`), and the value that the app sends to `registerDevice`: `sandbox` from a development bundle, else `production` (`packages/core/client/internal/lib/notify/device-options.ts`). So a release bundle in a debug binary gets no push.
