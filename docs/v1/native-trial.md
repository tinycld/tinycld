# Trial of the native libraries

One native debug binary for each platform, with the libraries that `native-modules.md` keeps. A temporary screen used each library. The screen is not in the repo.

- **Date:** 2026-12-21. **Ferrobase commit:** `9d72e487`, the first pin, but for a cell that names another one. **One:** 2.24.0. **React Native:** 0.88.0.
- **iOS:** simulator iPhone 17 Pro Max, iOS 26.5. **Android:** emulator with API 37, arm64, 16 KB pages.
- **Bundle columns:** `ferrobase build` and `ferrobase build-native` with one import of the full library (`import * as`), one library at a time.
- **Run columns:** the bundle of `ferrobase dev`. A row says so when a release bundle gave another result.
- **Not run:** a real phone, a release binary, the push service.

## The binary

`node scripts/native-debug.mjs <ios|android>` built, installed and started the app on both platforms. The shell shows, and a change of its text shows with no new build.

- 2026-12-22: the script ran to its end with `--device` on both platforms: build, install and start.
- **The Android emulator reaches a server of this computer through `adb reverse tcp:<port> tcp:<port>`**, at `http://127.0.0.1:<port>`. The app refuses `http://10.0.2.2`, because it is not a loopback address.
- **The debug binary asks for its bundle on port 8081.** For another port on Android, use the same port number on the device and on the computer: `ferrobase dev` answers 403 to a request with another port in `Host`, and the app shows `Unable to load script`.
- **Order of the commands:** stop `ferrobase dev` before a native build, and start it again after the build. The native build writes tens of thousands of files into the app directory. At `b2088dee`, `ferrobase dev` read them and gave no answer for more than 11 minutes (G40), so the app showed `No script URL provided`. At `2e5c2431`, `dev` does not watch `ios/`, `android/` and `.expo/`, but no native build ran beside it yet, so keep this order. A save of another file that the app does not use, such as a `.md` file, does nothing.
- **The shell needs its own background and safe area.** The start route draws no background, so on Android the launch image stays visible behind the text. On both platforms, the status bar covers the text. The shell of core must draw both.
- One shows a warning in development: `The ONE_SERVER_URL environment variable is not set`. One uses the address of the development server in its place.
- **Until the pin `2e5c2431`, a reload from `ferrobase dev` during the start of the Android app stopped the app (G81).** Now such a reload waits for the end of the start. It was not tried again on Android: see "Next pin raise" in `FERROBASE-GAPS.md`. The old red screen showed `Failed to install Nitro: ReactApplicationContext.javaScriptContextHolder is null!`, or `[Worklets] JavaScript context is not available yet`. The first text is from `react-native-nitro-modules` 0.37.1 (`NitroModules.kt`: `install()` gives it when the React context has no JS context holder).
    - Seen three times on 2026-12-23, on the Android emulator, with a load of the computer above 240. Then reproduced on the same day: a start of the app, and 0.5 s later a new or removed route file, which makes `dev` send a reload. With a load from 18 to 39 (14 cores, a build in 2 s), five of five tries showed the red screen. With a higher load, four of seven did: in the other three the build took 38 s to 48 s, so its reload did not come in the first seconds.
    - The app did not recover by itself. After the next save, the page was black for 20 s and more (two tries), and after "RELOAD" on the red screen for 25 s (one try). Close the app and start it again: that worked each time.
    - A save with only a hot update during the start did no harm (one try), and a reload of an app that runs worked (one try).
    - On iOS at `6fcd7676` (2026-12-23, simulator iPhone 17, iOS 26.5): five starts, each with a new route file 0.5 s later. No red screen, and each time the app came up again after the reload. But the build of the change took about 16 s or more, so the reload came after the start had ended. So this does not prove a reload in the first seconds.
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
| `Stack` of One (`@react-navigation/native-stack` and `elements`) | works | works | works | works since `9ac16922` (G42): header, push, second screen, back with a swipe | works since `9ac16922` (G42): header, push, second screen, back |
| `Tabs` of One (`@react-navigation/bottom-tabs`) | works | works | works | failed at `9d72e487` by G42, which is merged. Not run since | the same |
| `react-native-web` 0.21.4 | works | works | works | not run: for web only | not run: for web only |
| `@shopify/flash-list` (fork) | works | works | works | works: rows and scroll | works: rows and scroll |
| `@op-engineering/op-sqlite` 18.2.5 | works | works | works | works: SQLite 3.53.4 | works: SQLite 3.53.4 |
| `react-native-keychain` 11.0.0 | works | works | works | works: write, read, delete. `getSecurityLevel` **ends the app**: do not call it on iOS | works: write, read, delete |
| `@ferrobase/client/auth/native` | not run: for native only | works | works | works since `9ac16922` (G46), with `secureStorage({ platform: Platform.OS })` | works, the same |
| `@tanstack/db`, `@tanstack/react-db` 1.0.0-rc.1.6 | works | works | works | works | works |
| `react-native-nitro-image`, `react-native-nitro-web-image` 0.15.2 | fails: `Could not resolve 'react-native/Libraries/NativeComponent/NativeComponentRegistry'`. For native only: web uses `<img>` | works | works | works: see "Images" | works, but `loadImage` refuses an animated image: see "Images" |
| `react-native-external-keyboard` 2.0.2 | works | works | works | not run: needs a hand. The view shows. No tool here sends a hardware key to the simulator | works: key down, key up and Ctrl |
| `react-native-worklets` 0.14.1, `react-native-reanimated` 4.8.1 | works | works | works | works: a worklet of the app gives its value, a view turns, and `withTiming` moves a view to its end value | works: `withTiming` moves a view to its end value |
| `react-native-gesture-handler` 3.5.0 | works | works | works | works since `9ac16922` (G43): the callbacks run on the UI thread. See "Gestures" | works, the same |
| `react-native-drax` (fork) | works since `27adc964` (G52): see "Drag and drop on the web" | works | works | works since `9ac16922` (G43): a drag sorts the rows of `SortableList` | works, the same |
| `react-native-marked` 8.3.2 | works since `2e5c2431` (G79), in a production build: see "Markdown". `dev` was not tried again. At `b2088dee` it failed when it showed | works | works | works since `b2088dee` (G41), also in a release bundle: see "Markdown" | works: title, bold text, link and list. `MarkdownRenderer` did not run |
| `FlatList` and `SectionList` of `react-native` 0.88.0 | works | works | works | works since `b2088dee` (G41): the rows show. A release bundle was not run again | works, the same |
| `react-native-safe-area-context`, not listed in `package.json` | works | works | works | works since `9ac16922` (G42), inside `Stack`: the build takes the copy of One. In your code, import from `one` | the same |
| `@gluestack-ui/core` 5.0.15, `@gluestack-ui/utils` 5.0.6 | works since `4f345674` (G37): the button builds and shows. Others: not run | works | works | works: button. Others: not run | works: button. Others: not run |
| `@sentry/react-native` 8.34.0 | works | works since `27adc964` (G39) | the same | works since `27adc964` (G39), in development and in a plain bundle: see "Error reports" | the same |
| `react-native-blob-util` 0.25.1 | works | works at `237dde5b` (G38), with the patch below | the same | not run yet | not run yet |
| `react-native-pdf` 7.0.5 | fails: `Flow is not supported`. For native only | works at `237dde5b` (G38) | the same | not run yet | not run yet |

**The patch of `react-native-blob-util`.** With no patch, `build-native` gives 7 `missing_export` warnings: the library exports type names again with no `export type`, and one name that does not exist (`URIUtil`). `patches/react-native-blob-util@0.25.1.patch` changes only those lines. With it, the one warning of `build-native` on each platform is the direct `eval` of `react-native-worklets`.

**The native set changed with the patch: an app with this change needs new debug builds.** Ferrobase puts each patch of a native library in the fingerprint. The values at `237dde5b`:

| Fingerprint | Before | With the patch |
|---|---|---|
| iOS, debug | `4fcc2c618a7d960b7078` | `8a749ff60051521bc7d9` |
| Android, debug and release | `63ff88164f0514f547ee` | `121eb0644cd63cdf6013` |
| iOS, release | `459ab50264d36a9312df` | `85700db9f417fba0b280` |

The run in a release bundle used the debug binary with the output of `build-native --plain-js` from a local file server.

## Sign-in

- **Date:** 2026-12-22. **Ferrobase commit:** `4f345674`.
- **iOS:** simulator iPhone 17. **Android:** emulator with API 37, arm64, 16 KB pages.
- A script pressed and typed in the debug binary. Two `ferrobase serve` processes on two ports were the servers.
- **Bundle column:** "dev" is the bundle of `ferrobase dev`. "plain" is the bundle of `build-native --plain-js` from a local file server.

| Step | Bundle | iOS | Android |
|---|---|---|---|
| Connect to a server | dev, plain | works | works |
| Wrong password | dev | works: one message, the form stays | works: the same |
| Sign in | dev, plain | works | works |
| Stop and start: still signed in | dev, plain | works | works |
| Sign out, stop and start: signed out | plain | works | works |
| Two servers, a user on each, six changes, about 1 s apart on iOS and 2 s on Android: both stay signed in, also after a start | dev | works | works |
| Remove a server, the current one or another, and add it again: the password is necessary | dev | works | works |
| Remove the current server while another one is saved: the list of servers shows, and no server opens by itself. The other server is still signed in after a press on it | plain | works. The press on the other server: not run | works |
| Start while the server does not answer: the user can change the server, and the app goes on when the server is back | iOS plain, Android dev | works | works |
| Address of another kind of server, of a server with no answer, of one that sends on to another address, and `http` on another computer: refused, each with its own message | dev | works | works |
| Link with `?from-server=`: changes nothing | plain | works | works |
| Delete the app, install it again, choose the same server: the password is necessary | plain | works | not run |
| Invite link, app stopped: opens the server of the link, sets the password, signs in | plain | works | works, also with no saved server |
| Reset link, app running: sets the new password, and the sign-in with it works | plain | works | works |
| Link to another server than the current one, or with no server saved: a card asks first. Before "Open", the log of that server has no request. "Cancel" changes nothing. "Open" goes on with the invite | plain | works | works |
| Link in the first second after the start of the app | plain | can be lost, see below | can be lost, see below |
| Link that starts a new activity while the process of the app still runs: the page of that link opens, also for the same link a second time | plain | - | works |
| Link that names `http://192.168.1.5`: a message with the reason, and no form | plain | works | works |
| Soft keyboard open on the sign-in form: the field and the button are visible | plain | not run | works |
| Soft keyboard open on the invite form: the field and the button are visible | plain | works | works. With the notice about another signed-in user, the lower edge of the button is below the keyboard |

- `response.url` is the final address after a redirect, on both platforms.
- The server accepts the sign-in and the refresh of the app, which have no `Origin`. The answer has `refreshToken` in its body and sets no cookie.
- **iOS keeps the Keychain items when the user deletes the app.** So the first run of an installation on iOS deletes the refresh tokens of an earlier one, before the app reads a token (`packages/core/client/internal/lib/token-storage.native.ts`).
- **Links to the app:** `tinycld://a/accept-invite?server=<origin, URL-encoded>#token=<token>`, and the same for `reset-password` and `setup`. The app takes the token out of the link before One reads the link. The token was not in the log of the device, and not in the files of the app. With no `server`, the link opens on the current server.
- **Each web page and each app can open such a link.** So a link to another server than the current one shows a card first. Before the user presses "Open", the app sends nothing to that server and saves nothing. A link that names a server that the app refuses opens no form.
- **A link that comes before the root layout is loaded is lost (G49).** The app then shows its start page, and the user must open the link again. From the moment that the root layout is loaded, the app keeps each link. There are two causes:
  - Before React Native has a context, the native code drops the link. `MainActivity` does not keep the new intent, and `SceneDelegate` does not keep the URL. The prebuild of One generates both files (`vxrn` 2.24.0, `src/exports/prebuildWithoutExpo.ts:3602` and `:204-235`), not Ferrobase.
  - After that, on Android at 1 s, the `url` event reaches the JavaScript before code of the app listens. The native entry (`entry_module` in `crates/ferrobase-build/src/native/entry.rs` at `4f345674`) loads the root layout only at the first render.
- The table shows how many of ten links opened, by the time after the start of the app. The debug binary loads its bundle from a server, so a release binary has other times: not run.

  | Time | iOS | Android | Android before the repair |
  |---|---|---|---|
  | 0.3 s | 0 | 0 | 0 |
  | 0.6 s | 0 | 0 | 0 |
  | 1 s | 8 | 3 | 0 |
  | 2 s | 10 | 10 | 6, with other work on the computer |

- **Known limit on Android: an old link can take the place of a newer one.** Android can make the activity again with its first intent: when the system reclaims it, or when the font size, the display density or the language changes. A link L from that intent then replaces a later link M that is not finished, and the text that the user typed for M is lost. The JavaScript cannot tell this from a second tap on L. A new tap on M repairs it. The app sends nothing without the consent of the user. This comes from the code: not run on a device.
- **The log names the page of each link that the app takes** (`core.link-token`), and not the token or the server. A lost link with no such line did not reach our listener.
- **Another app can claim the scheme `tinycld`.** It then gets the link, with the one-time token and the name of the server. The system gives no protection against this: only an `https` link with a checked domain does.
- **A mail link opens the app for each server since `27adc964` (G48).** The link in the mail goes to a page of the server, and "Open in the app" on that page is a `tinycld:` link. See "Links in a mail" in `CONVERSION.md`.
- **The domain in `vite.config.ts` serves one server only.** An `https` link of a mail opens the app for `demo.tinycld.org`. For each other server it opens the browser. **Not run:** an `https` link on a device.
- **The keyboard covered the button on both platforms.** `KeyboardScrollView` in `PreAuthScreen` repairs it. `automaticallyAdjustKeyboardInsets` of iOS alone moves only the field into view, not the button.
- **The pages before the sign-in have `<Slot>` only,** so there is no back gesture on iOS. The list of servers has its own "Back" control. The pages of the signed-in app have a stack: see "The shell".
- iOS asks to save the password after a sign-in.
- The Android emulator has no secure hardware, so the log has one warning: `The key store of this device has no SECURE_HARDWARE level`. Before the first unlock after a start of the device, Android does not start the app. After it, the user is still signed in.
- **Not run:** a real phone, a device with no network at all (the server was stopped), HTTPS.

Three repairs were necessary, two for native and one for web:

- **iOS ended the app at the first write of the refresh token.** `@ferrobase/client/auth/native` calls `getSecurityLevel` of `react-native-keychain`. The spec of the package names it for both platforms, but its iOS module does not have it. A patch of the package repaired it. Since `9ac16922` (G46), `secureStorage` takes the platform and does not make the call on iOS, so the patch is gone.
- **Each live query failed on native**, with `The value provided for alias "user" is not a Collection`. The alias of `@tanstack/db` in `tsconfig.json` named the directory of the package, and native then takes its CommonJS file. `@tanstack/react-db` takes the ES module. Since `27adc964` (G47), the build gives one file for both. The app no longer has the alias, and a live query works on both platforms without it.
- **`useThemeColor` gave no color on web.** `uniwind` reads a color from a hidden element, and that element was not in the document. `patches/uniwind@1.14.0.patch` puts it back into the document before each read. Native does not use this code.

### Run at `9ac16922`

- **Date:** 2026-12-22. **iOS:** simulator iPhone 17. **Android:** emulator with API 37, arm64.
- New debug binaries, made by `scripts/native-debug.mjs` with the package `react-native-keychain` as it is published. The bundle was "plain". Two `ferrobase serve` processes of the new binary were the servers.

| Point | iOS | Android |
|---|---|---|
| Sign in, stop and start: still signed in | works | works |
| Sign out, stop and start: signed out | works | works |
| The server gives `refreshToken` in the body and no cookie, and the app renews its session with it after a start | works | works |
| Delete the app, install it again, choose the same server: the password is necessary | works | not run. After the data of the app was cleared, the password is necessary |
| `tinycld://a/reset-password?server=<other origin>#token=x` shows the card, and the other server gets 0 requests before "Open" | works | works |
| Soft keyboard open on the sign-in form: the field and the button are visible | not run | works |
| `<Stack>` of One in a temporary route: header, push, back | works | works |
| Pan gesture on the UI thread in a temporary route | works, see "Gestures" | works |

- After "Open", the first request to the other server is `GET /api/core/public-config`.
- **Not run on a device:** the recovery codes when the device cannot keep the sign-in. `tests/e2e/invite-links.spec.ts` runs it on web.

### Run at `27adc964`

- **Date:** 2026-12-22. **iOS:** simulator iPhone 17. **Android:** emulator with API 37, arm64. The debug binaries of the run before: their fingerprints did not change. The servers were `ferrobase serve`.
- A script took each link from "Open in the app" on the page of the server, and gave it to the device. It did not tap the link in the browser of the device.

| Point | iOS | Android |
|---|---|---|
| The invite link shows the card of the other server. After "Open", the new user is signed in | works | works |
| The reset link of another server shows the card, and the new password is set | works, with a link of the current server and a signed-in user | works |
| The setup link of a server with no owner opens the setup form. The form was not sent | works | works |
| The setup link of a server that has an owner opens the start page | works | works |
| The links `verify` and `email-change` show "The app cannot open this link". Since then they have pages of their own, and nobody ran those on a device | works, with `verify` | works, with `email-change` |
| A live query (the theme of the user) with no alias of `@tanstack/db`: it reads, writes and survives a start | works | works |

- **The setup line and an invite link of `ferrobase dev` open the app since `b2088dee` (G74).** Run on both devices: the page of the server answered 200, and the address of its "Open in the app" opened the setup page and the invite page. "Continue in the browser" shows only when the operator set the template of the link.

## Error reports

- **Date:** 2026-12-22. **Ferrobase commit:** `27adc964`. The debug binaries with a plain bundle, because a development bundle sends nothing. A program on the computer took the reports in place of Sentry. Each error had an address with a token in its query and in its hash.

| Point | iOS | Android |
|---|---|---|
| `log.error` with the address in the message and in `extra` | arrives, with `[Filtered]` in place of the token | the same |
| A record from before the server answered | arrives after the server is back | the same |
| A crash of the native code, after a request with the token and touches on labelled buttons | arrives after the next start. No address, no token, no label | the same |

- `Sentry.nativeCrash()` does not end a debug binary on Android: React Native catches the exception and shows it. The crash of the table is the signal `SIGSEGV`.
- **Breadcrumbs in the report of a native crash,** in the release binaries with an update of the later options in `lib/sentry.ts`. Before the crash: the app went to the background and came back, one request, and touches on labelled buttons. iOS: none. Android: one, a line of our own log (`core.token-storage`), which is scrubbed. No breadcrumb of the activity, the network or a touch.
- The library has no option in JavaScript for the breadcrumbs of touches on Android. No crash run had one.
- No session goes out. The first iOS crash with these options still sent the session that the version before had started.
- **The library is in the native bundle now, so the iOS link set has the group `widgets`.** The analysis finds the text `"widget"` in the library. The fingerprint of a release binary changed from `d1008653872566717b6c` to `e732812d45b769d9451f`: an older release binary of iOS cannot run a new bundle.

## A bad update

- **Date:** 2026-12-22. **Ferrobase commit:** `27adc964`. Release binaries for the simulator and the emulator, with the bundle of `build-native`, and updates from `ferrobase ota publish`. A temporary page called `connectUpdates`, because the app does not do it yet.

| Update | iOS | Android |
|---|---|---|
| A good one | runs after one reload | the same |
| One whose root layout throws in its first render | the app goes back to the update before, and shows no error screen | the same |
| One that throws in the frame after the first render | our error screen shows, and the report arrives. "Try again" opens the page when the cause is gone | the same |

- **After the app goes back, it has no connection to the server.** The bad update is still the current one, so the server refuses the older build as stale (4005). The records are empty, because the app keeps none on the device. It connects again only after `ferrobase ota rollback` or a new release, and the next request for an update. After 24 h the device tries the bad release again. The app now shows a message: see "The updates of the app".
- An error of a route with no `ErrorBoundary` export shows the view of One, and gives no report. Each route file must export it.
- **`ota embed` needs a clean `node_modules`.** `one prebuild` changes files that the fingerprint reads, and `ota embed` then refuses the bundle. Run it before the prebuild, or after a new install. On iOS it reads the compiled pods, so there only the second way works.

## The updates of the app

- **Date:** 2026-12-23. **Ferrobase commit:** `b2088dee`. **iOS:** simulator iPhone 17 Pro, iOS 26.5, with a release binary. The bundles came from `build-native`, and the updates from `ferrobase ota publish`. The app itself asks for its updates (`app-updates.native.ts`). **Android: nothing ran.** It needs a release binary, and the run on the emulator of that day had only the debug binary, where the updates are off.
- Three temporary packages gave the tab bar something to show. A small proxy made one server slow, or took it away. None of this is in the repo.

| Step | iOS |
|---|---|
| The server has no release for the device (404) | works: the app opens, with no notice |
| A good update, at the start | works: it runs after one reload |
| A good update while the app runs, and then a `SIGHUP` to the server | The app reloads at once. **A text that is not saved and the open page are lost** |
| The download is longer than 3 s | works: the app opens, first with "The server has another version of the app.", then with "A new version is ready." and "Restart". Restart starts the new version |
| A bad update (its root layout throws in the first render) | works after a repair: the app goes back and shows "This update failed on this device. Wait until the server withdraws it." No notice of the connection shows |
| `ferrobase ota rollback`, then the app to the back and to the front | works: the notice goes and the app connects again, with no restart. The screens start again at the first page |
| A switch to another server and back, before the first one answers | works: the app ends with the server of the last press, also in the file with the address |
| An operation of the server with a migration (a new package, then `SIGHUP`), and the same bundle | works after a repair: the server closes the connection, the check says that the bundle is right, and the app connects again by itself. A save after it reached the server |
| A new version while the way to the updates is away | works after a repair: "The app did not get the version that the server needs." and "Try again". The app also tries again by itself after 3 s, 6 s, 12 s, 24 s and then each 30 s. Both ways started the new version |
| No server is left | works: the file with the address is empty |
| The notices in light and in dark | works |

Four repairs were necessary:

- **After a refused connection the app stayed without data until a restart**, when the bundle was right already or the check failed. `stale-recovery.ts` now acts on the result of the check, and tries again with a growing pause. The new connection takes the place of the old one only when it is open, so the screens stay during the tries.
- **The notice gave no way to try again.** It now has a button.
- **The wrong notice showed after a bad update.** The check at the start ended later than the refusal of the server, and its result took the place of the newer state. The app now shows the last state of the module.
- **The notice covered the back control of a page**, and it can stay for hours. It now leaves the two ends of the header free. Its text now says that the app cannot load or save data.

Not run: the check when the app comes to the front after 15 min, with an update that waits. The unit tests have the state (`staged`), and the slow download shows the same notice.

### Steps for a person

You need a server that you can stop. `<data>` is its data directory, and `<platform>` is `ios` or `android`. Start with a clean install of the packages. The steps for iOS ran on 2026-12-23. The steps for Android come from `e2e-native/build-binaries.sh` of Ferrobase and did not run for this app on that day.

**The bundle of the binary, on both platforms:**

1. `node scripts/build-editor-page.mjs`. The steps below do not write the pages of the editors again.
2. `ferrobase ota patch --app . --check`.
3. `ferrobase fingerprint --app . --platform <platform> --configuration release`. The output is `<fingerprint>`.
4. `ferrobase build-native --app . --platform <platform> --out <dir-a> --fingerprint <fingerprint>`.

**The iOS binary, for the simulator:**

1. `TINYCLD_RUNTIME_VERSION=<fingerprint> pnpm exec one prebuild --platform ios`. The push service is then that of the stores. Only `TINYCLD_APS_ENVIRONMENT=development` gives the other one, and `native-debug.mjs` sets it.
2. In `ios/`: `SKIP_BUNDLING=1 xcodebuild -workspace TinyCld.xcworkspace -scheme TinyCld -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath build/dd ARCHS=arm64 ONLY_ACTIVE_ARCH=NO build`. The app is in `build/dd/Build/Products/Release-iphonesimulator/TinyCld.app`.
3. Delete `node_modules` and run `pnpm install --frozen-lockfile`, because the prebuild changed it.
4. Copy `<dir-a>/bundle.hbc` to `main.jsbundle` in the `.app`, and `<dir-a>/assets` into the `.app`.
5. `ferrobase ota embed --app . --bundle <dir-a> --record-out <the .app>/ferrobase-link-set.json`. Write its output to `one-updates-embedded.json` in the `.app`.
6. `codesign --force --sign - --timestamp=none <the .app>`.
7. `xcrun simctl install <udid> <the .app>`.

**The Android binary:**

1. `ferrobase ota embed --app . --bundle <dir-a>`, before the prebuild. Keep its output.
2. `TINYCLD_RUNTIME_VERSION=<fingerprint> pnpm exec one prebuild --platform android`.
3. In `android/app/src/main/assets`: write the output of step 1 to `one-updates-embedded.json`, and copy `<dir-a>/bundle.hbc` to `index.android.bundle`. Copy the directories `drawable-*` and `raw` of `<dir-a>` to `android/app/src/main/res`.
4. In `android/`: `./gradlew --no-daemon generateCodegenArtifactsFromSchema`. Then run `./gradlew --no-daemon --init-script <file> assembleRelease`. The file disables the task `createBundleReleaseJsAndAssets`: `allprojects { tasks.matching { it.name == 'createBundleReleaseJsAndAssets' }.configureEach { enabled = false } }`.
5. `adb -s <serial> install app/build/outputs/apk/release/app-release.apk`, and `adb -s <serial> reverse tcp:<port> tcp:<port>`.

**The trial:**

1. Only for iOS, one time: `ferrobase ota register --data <data> --fingerprint <fingerprint> --record <the .app>/ferrobase-link-set.json`.
2. `ferrobase ota publish --data <data> --bundle <dir-a>`.
3. Start the server again. A server that started with no line gives no updates.
4. Start the app, connect to the server and sign in.
5. **Good update.** Change a text of a page, make a bundle in `<dir-b>` and publish it. Close the app and start it. The new text shows after one reload, and "About" shows the new `Bundle`.
6. **Good update while the app runs.** Publish one more bundle. Send one request to `/ota/v1/production/hbc-<version>/<platform>/<fingerprint>/manifest.json`, then `kill -HUP` to the server. The app reloads by itself.
7. **Bad update.** Put `throw new Error('bad update')` into `App` of `app/_layout.tsx`, make a bundle in `<dir-c>`, publish it, and take the line away again. Close the app and start it. The page of the version before shows, with the notice "This update failed on this device."
8. **Withdraw it:** `ferrobase ota rollback --data <data> --platform <platform> --fingerprint <fingerprint>`. Wait 60 s. Put the app into the background and open it again. The notice goes, and the records show. Do not restart the app.
9. To do step 7 again, change the text of the error. The device does not try the same bundle again for 24 h.

## A field for numbers on Android

G96: a field with a numeric keyboard got no digits, and the delete key did nothing. **`patches/react-native-reanimated@4.8.1.patch` corrects it.** A binary from before the patch still has the fault: build a new one. The report to Reanimated is owed: see "The text of the report" below.

- **Date:** 2026-12-23. **Android:** emulator with API 37, debug binary, the bundle of `ferrobase dev`. The keyboard is Gboard, the only one of the image.
- **The cause is `react-native-reanimated` 4.8.1, in the stack of One. It is not `adb`, the keyboard, `TextInput` or our fields.** One puts each page of a `Stack` into a `REASharedTransitionBoundaryView` of Reanimated (`src/layouts/stack-navigator.tsx`). In the bad case, this view does not have the flag `PFLAG_HAS_BOUNDS` of Android. A parent view gives a key event only to a child with that flag, so the key stops there.
- **Why numbers and delete:** Gboard sends a digit of a numeric field, and each delete, as a key event. It sends a letter, and a digit of a text field, as text (`commitText`), which does not use that way. So a text field gets its text, and only its delete key does nothing.
- **It can occur on a phone too:** a touch on the keys of the screen fails in the same way as `adb`.
- **When:** on the first page of the stack after a start of the app, in five of five starts. In one of them the settings showed first, and a link then opened the page. A page that opened later was good in three of three tries: Branding from a touch in the settings, the stack that opened again after a page outside it, and then a link from the settings.
- **Why the flag is missing** (measured, see below): `coverParent()` sets the four edges of the view one by one, and that does not set the flag. The layout then finds the same edges, and does not set it either. The file is the same on the `main` branch of Reanimated on that day.

**The measured order, without the patch.** A log in the view wrote its bounds and the flag before and after each call. Two of two starts gave the same order. The parent had no size when the view came into the window, so the first text of this document about the order was wrong in that point.

| Step, first page after a start | Bounds of the view | Parent | Flag |
|---|---|---|---|
| `onAttachedToWindow`, `coverParent()` | 0 x 0 | 0 x 0 | no |
| The first layout, with an empty frame: "not changed" | 0 x 0 | 0 x 0 | no |
| The parent gets its size. Its layout listener calls `coverParent()`: `setRight`, then `setBottom` | 1080 x 2055 | 1080 x 2055 | **no** |
| The layout with the full frame: "not changed", because the edges are the same | 1080 x 2055 | 1080 x 2055 | **no** |
| 3 s later | 1080 x 2055 | 1080 x 2055 | **no** |

On a page that opens later, the first layout has the full frame and comes before the view is in the window. It changes the edges from 0 x 0, so it sets the flag. Three of three such views had the flag, and their fields got each digit and delete.

**The patch.** From API 29, `coverParent()` calls `setLeftTopRightBottom(…)`, which sets the flag. The minimum API of the app is 24 (`minSdkVersion` of the built project), and that method is not public before 29. There, the view does one layout of 1 x 1 when it is made: this sets the flag, and Android never removes it. Gradle compiles the Kotlin files of Reanimated for each build, so the patch gets into the binary: the class in the APK calls the new method.

**With the patch**, on the same emulator, by touches on the keys, ten digits and three deletes in each field:

| Test | Result |
|---|---|
| 5 starts, `numeric`, `decimal-pad` and `NumberInput` on the first page of the stack | 5 of 5 for each field, and the log shows the flag |
| 5 starts of the same kind with the binary of `scripts/native-debug.mjs`, with no log in it | 5 of 5 for each field. Two more starts did not get to a page, with a very high load of the computer, so they say nothing about the patch: the test stopped one after 4 min on the launch image, and in the other the network of the emulator broke the download of the bundle |
| 2 starts with the way for the older versions, forced on API 37 | 2 of 2 for `numeric` and `decimal-pad`, and the flag is there before the view has a parent. **No device before API 29 was run** |
| A page that opens later, and a page in a second stack | each digit and delete |
| Push, back with a button, system back, and a page with `presentation: 'modal'`, in a film of each | looks the same as without the patch. After each, a touch works, and the page scrolls to its end and back |
| A shared transition (`sharedTransitionTag`) between two pages of one stack, push and back | the view moves and changes its size to its new place |

- **iOS:** the patch has only Kotlin code, so no iOS binary was built for it. A debug binary of another lane, with the same native libraries, ran the bundle of the patched install on a simulator: the app started, a user signed in, and one push and one back worked. This proves that the JavaScript of the patched install is good. It does not prove a new iOS build.
- **The patch changes the fingerprint of the Android app only.** An Android debug binary from before it shows "the debug binary was built for another native set". The value of Reanimated in the iOS fingerprint is the same with and without the patch.
- The app has no shared transition of its own. Between two pages of a stack inside another stack, the shared transition did not run, also without the patch: from its source, Reanimated takes the outer view as the active one.

Each try of the next table is without the patch: ten digits and then three deletes. "Received" is `onChangeText`.

| Field, plain `TextInput` but for the last three | Way | First page of the stack: digits, deletes | Outside the stack: digits, deletes |
|---|---|---|---|
| `keyboardType` default | key events | 5 of 5, **0 of 5** | 5 of 5, 5 of 5 |
| default | `input text` | 5 of 5, **0 of 5** | not run |
| `numeric` | touch | **0 of 5, 0 of 5** | 5 of 5, 5 of 5 |
| `numeric` | key events, `input text` | **0 of 5, 0 of 5** for each | not run |
| `decimal-pad` | touch | **0 of 5, 0 of 5** | 3 of 5, 4 of 5 (see below) |
| `decimal-pad` | key events | **0 of 5, 0 of 5** | 5 of 5, 5 of 5 |
| `number-pad` | touch | **0 of 6, 0 of 6** | not run |
| `inputMode` numeric, decimal | touch | **0 of 5, 0 of 5** for each | not run |
| `decimal-pad` with `value` | touch | **0 of 5, 0 of 5** | 2 of 5, 4 of 5 (see below) |
| the same with a render of 150 ms; with `defaultValue` | touch | **0 of 5, 0 of 5** for each | not run |
| `decimal-pad` with `onKeyPress` | touch | **0 of 5, 0 of 5** | 5 of 5, 5 of 5 |
| `TextInput` of core | touch | **0 of 5, 0 of 5** | not run |
| `NumberInput` | touch | **0 of 5, 0 of 5** | 5 of 5, 5 of 5 |
| `PlainInput` | touch | **0 of 5, 0 of 5** | 5 of 5, 5 of 5 |

- **The lower numbers outside the stack** come from the test: the script pressed before the keyboard was there, with a high load of the computer. Mostly the first digits were missing. `NumberInput` gave 3 of 5 with a short wait, and the 5 of 5 of the table with a wait of 3 s after the keyboard. The rows of `decimal-pad` were not run again with that wait.
- **The proof:** a debugger followed one delete key from the window through each view. It stopped at the boundary view, whose flags were `0x10098a0`, without `0x10`. The debugger then set that one bit, and nothing else changed. Each of four tries (touch and key events, `decimal-pad` and `numeric`) then got all digits and deletes.
- **Outside of the app:** a small native app with six `EditText` fields (text, number, decimal, phone, and two with a copy of the key listener of React Native) got each digit and delete, by touch, key events and `input text`, one try each. Its log shows `sendKeyEvent` for the digits of a numeric field.
- **Not run:** another keyboard, the keyboard of the emulator, `show_ime_with_hard_keyboard`, and React Native without One. The proof does not need them.

**A test on Android** that types numbers must wait until the keyboard shows.

### The text of the report

The owner files it in the Reanimated project. Then write its address here. Remove the patch when a version with the correction is in `package.json`.

> **Title:** [Android] Text fields get no key events on the first screen: `REASharedTransitionBoundaryView` never gets `PFLAG_HAS_BOUNDS`
>
> **Versions:** react-native-reanimated 4.8.1 (the file is the same on `main` on 2026-12-23), react-native-worklets 0.14.1, react-native 0.88.0 (New Architecture), Android emulator with API 37, Gboard.
>
> **What happens.** A `TextInput` inside a `SharedTransitionBoundary` that mounts with the first screen of the app gets no key events. With Gboard, a field with `keyboardType="numeric"` or `"decimal-pad"` gets no digits, and the delete key does nothing in any field. Letters work, because the keyboard sends them with `commitText`. A boundary that mounts later works.
>
> **Reproduction.** Close the app fully, start it, touch the field, and press digits and delete on the keyboard of the screen. It fails at each start (5 of 5). We saw it with a boundary around each screen of a native stack (`react-native-screens`). This smaller form was not run alone:
>
> ```tsx
> import { TextInput, View } from 'react-native'
> import { SharedTransitionBoundary } from 'react-native-reanimated'
>
> export default function App() {
>     return (
>         <View style={{ flex: 1, paddingTop: 100 }}>
>             <SharedTransitionBoundary isActive>
>                 <TextInput keyboardType="numeric" placeholder="numbers" />
>             </SharedTransitionBoundary>
>         </View>
>     )
> }
> ```
>
> **Measured order**, with a log of the bounds and of `mPrivateFlags & 0x10` in the boundary view:
>
> 1. `onAttachedToWindow`: the parent is 0x0 and the view is 0x0. No flag.
> 2. `layout(0, 0, 0, 0)`: no change, so `View.setFrame` does not set the flag.
> 3. The parent gets its size, and its layout listener calls `coverParent()`. `setRight` and `setBottom` make the view 1080x2055. No flag.
> 4. `layout(0, 0, 1080, 2055)`: the edges are the same already, so `setFrame` does nothing. No flag, and it does not come later.
>
> For a boundary that mounts later, the first `layout()` has the full frame and comes before the attach. It changes the edges, so it sets the flag.
>
> **Cause.** `ViewGroup.dispatchKeyEvent` gives a key event only to a focused child with `PFLAG_HAS_BOUNDS`. Only `View.setFrame` sets that flag, and only when an edge changes. `setLeft`, `setTop`, `setRight` and `setBottom` change the edges and do not set it.
>
> **Proposed change.** In `coverParent()`, use `setLeftTopRightBottom(left, top, right, bottom)` from API 29: it calls `setFrame`. It is not public before API 29. There, one `layout(0, 0, 1, 1)` in `init`, and then `layoutFrame.setEmpty()`, sets the flag before the first `coverParent()`, and Android never removes it. With each of the two ways, all digits and deletes arrive on API 37. Push, back, a modal screen, touches, scrolling and a shared transition work with the first way. We did not run a device before API 29.

### A link that does nothing on Android

**A link that comes during the start of the app is lost. It is G49, and it stays so by an owner decision of 2026-12-23:** the user gets the start page, and a second tap works. See "Links to the app" in "Sign-in" for iOS and the two causes.

**Rule for each test and each hand step:** send a link only to a stopped app, or to an app whose first page shows. Never send it during the start.

In three tries of an earlier run, a link to an app that was already open did nothing for 5 s or 6 s. In one of them, the next link then opened the page of the first. This was not seen again.

| | |
|---|---|
| Steps | `adb shell am start -W -a android.intent.action.VIEW -d 'tinycld://a/<page>'`, with a debug binary and the bundle of `ferrobase dev`. A log wrote the time of the intent, of the `url` event in JavaScript and of the render of the page |
| An app that is open | **Not seen again:** 32 of 32 links came. The event came at most 65 ms after the intent. The page rendered at most 1 s after it, in each of the 27 tries that logged a render. The tries: with and without `-W`, from the home screen, with the keyboard open, and between pages of two stacks |
| A stopped app that the link starts, as a link in a mail does | **Works, 10 of 10,** with two pages and a signed-in user. No process of the app was there before. A link with a token was not run in this way |
| An app that is in its start | **The link is lost.** A link came 8 s after the start, and 21 s before the first line of JavaScript. No event came, and the app opened its first page. In a second try, a link 4 s after the start was lost too, and the same link after the start opened its page |
| Why it is lost (from the source, not measured) | React Native gives a new intent to JavaScript only as an event. Before JavaScript runs, nobody gets the event. `getInitialURL()` then reads the first intent of the activity, because `MainActivity` does not call `setIntent` in `onNewIntent` |
| Ruled out for an open app, in the 32 tries | `am start`, the activity, and the way from the event to the page |
| Not known | if the three late links came during a start or a reload of the app. A reload also ends the JavaScript, and a save in the app directory makes one. A link with a token during the start was not run |

## The settings and the organization

- **Date:** 2026-12-23. The binary, the simulator and the temporary packages of "The updates of the app". Seeds: `test-branding` on one server and `test` on the other. **iOS again**, where a cell or a text names 2026-12-24: simulator iPhone 17, iOS 26.5, debug binary, the bundle of `ferrobase dev`. **Android:** emulator with API 37, debug binary, the bundle of `ferrobase dev`, one server with the seed `test-branding`, a phone only. **Android again**, where a cell or a text names 2026-12-24: the same emulator at `27fb668ec`, in light only, `ferrobase dev` with the fixture packages and the seed `test-setup-alone`, and a second server with the seed `test-branding`.

| Step | iOS | Android |
|---|---|---|
| The connect page with no server | works | not run |
| The sign-in page and the More drawer show the logo and the name of the organization, and the initials when there is no logo | works | works with the logo, also with a logo that the phone saved (2026-12-24). The initials ran only in the setup: they show before the logo is chosen |
| A second server with another name: each sign-in page shows its own name | works | works (2026-12-24), also the logo of each |
| The start with the server away, then the app to the back and to the front with the server there: the name shows | works | not run |
| Branding: the saved values; the return key saves the name, and the drawer shows it | works. On 2026-12-24 also the name and the color with one press on "Save", with the keyboard open | the saved values show, and a text and the delete key work in the name. On 2026-12-24, one press on "Save" with the keyboard open saved the name. The return key did not run |
| Branding: another session saves the name while the user types: "Another person changed this to …" shows below the field, and the text of the user stays | not in this run | works (2026-12-24). The same person was signed in on the web, not a second admin |
| Branding with the keyboard open: one press on a color or on "Save" | works, after a repair | works, after a repair: see below. The page scrolls to its last row of colors |
| A member has no row "Branding" | works | works (2026-12-24) |
| About: `Bundle`, `App build`, the packages, and the two links open in the browser | works | `App build` and the packages show. A debug app has no `Bundle`. Each of the two links opens Chrome (the second on 2026-12-24). Chrome showed its page for a first start, so the address of the second was not seen |
| Servers: add, switch, remove (with a question) the other and the current one, disconnect. The other server stays signed in | works. On 2026-12-24, the change from the drawer wrote `Live Query Error` in the log. Repaired, and it works on the simulator: see "Two corrections after the run on iOS" | works (2026-12-24): add, a change from the drawer to a server that is still signed in, and remove of the other one, with its question. Remove of the current one and disconnect did not run |
| Appearance: theme, accent color | works | works: dark, and another accent |
| Appearance: the drag of an app in a page that scrolls. The page stays, and the tab bar follows | works | works. After the drag, an arrow of the same row moves it from its new place |
| Appearance: the arrow of a row | works (2026-12-24): the list, the arrows that are off, and the tab bar agree | works: the list, the disabled arrows and the tab bar agree |
| The close control of a notice | works (2026-12-24). Its target was 32 pt. Now it is 44 pt, and a press at its edge closes the notice. The action of a notice works too. Its target was 15 pt, and is 44 pt now. On 2026-12-30, a press 13 pt above and one 13 pt below its middle worked | not run |
| The saved order of the apps arrives after 2 s | The first app of the default order is open. Then only the tab bar changes | not run |
| The labels: "Drag to move Shop", the name of the organization one time | read from the list of the accessibility elements, not with VoiceOver | the same, not with TalkBack |

**The keyboard covered the end of a page with fields, on both platforms (repaired).** The window does not get smaller for the keyboard. On iOS, `automaticallyAdjustKeyboardInsets` makes room for it. On Android that prop does nothing, and the last five rows of colors of Branding stayed below the keyboard. `KeyboardScrollView` now does it for both, and it also scrolls until the button or the error text below the field shows: see "A page with a field" in `CONVERSION.md`.

The run on Android is of 2026-12-23: API 37, a phone in portrait, Gboard, debug binary, the bundle of `ferrobase dev`. The top of the keyboard was at 1517 px. "End" is the lower edge of the last thing on the page, after a scroll with the keyboard open. A temporary page, not in the repo, gave the long page, the long form, the long sheet and the editor.

| Place | What brings the inset | Result on Android |
|---|---|---|
| Branding, in light and in dark | `CoreSettingsScreen` | The field comes above the keyboard. The last row of colors shows. One press on a color, and one on "Save", works. Then Android scrolls back to the field, because its text changed |
| A field at the end of a long page | `KeyboardScrollView` | The field moves from 2032 to 1517. One press on the button below it works |
| `FormRenderer` with `scroll`, nine fields | The same | The last field, of more than one line, shows in full. The change from a text to a number field keeps the inset |
| The form builder, eight pages | The same | The title of the last page and "Add page" show. One press on "Add page" works |
| The drawer of a group | The same, in place of `DrawerBody` | The last person that the search finds shows. One press on "Add" works |
| The first page of the help | The same | It scrolls to the last topic |
| A sheet with twelve fields, "New group", the field panel of the form builder | The sheet itself | The sheet ends at 1517. There is no second inset |
| The search of the help | Nothing: the dialog hangs from the top, and ends at 1442 | The last topic shows. One press opens it |
| The connect page | `KeyboardScrollView`. In this run, it was the `KeyboardAvoidingView` that `PreAuthScreen` had before | "Connect" shows |
| An editor at the end of a long page | `EditorScrollView` | The caret stays above the keyboard after five new lines |

After the keyboard closed, the pages had their height from before, with no empty space above the tab bar. This was looked at on Branding, the long page, the long form, the long sheet, the form builder and the connect page.

**iOS**, the same day, simulator iPhone 17, iOS 26.5: Branding works as before. The last row of colors shows, one press on a color and one on "Save" works, and no empty space stays. The page does not scroll back to the field after a press on a color. In `EditorScrollView`, the caret stays above the keyboard. The debug binary was the one of another lane, and the app warned that it was built for another native set. The other places of the table did not run on iOS.

**iOS again**, 2026-12-30, simulator iPhone 17, debug binary with the fitting fingerprint, the bundle of `ferrobase dev`, in light. Two faults had one cause: iOS moved only the field above the keyboard, and not what is below it.

| Place | Before the correction | After it |
|---|---|---|
| The connect page with eight servers | the lower edge of the field and "Connect" are behind the keyboard | the field, its hint and "Connect" show after one touch on the field, and one press on "Connect" works. No empty space stays |
| The sign-in form | not run | "Sign in" shows for each of the two fields, and one press on it works |
| The field for a color | in the first step of the setup, the error text is behind the keyboard | in Branding, the hint and the place of the error text show, and the edge of "Save" |
| The last field of "AI classification" | not run | the hint and most of "Save" show |
| The drawer of a group | not run | one press on "Add" works with the keyboard open |

A turn of the phone to landscape and back, with the keyboard open in the sign-in form: the field and "Sign in" show each time.

**Not run on iOS:** an iPad, with a keyboard that floats or is split. By the source of React Native, the room for the keyboard can stay after such a keyboard leaves the edge of the screen, on each page with `KeyboardScrollView`.

**Not run on Android:** landscape, a tablet, another keyboard than Gboard, and a keyboard that changes its height while it is open. By its source, React Native 0.88 sends `keyboardDidShow` again for a new height.

**On Android, the keyboard stays open after a sheet or a dialog with a field closes (corrected: on 2026-12-24, "Cancel" and "Save" of "New group" passed on Android. See "Keyboard and overlays". The search of the help did not run again).** Steps: **Settings**, **Groups**, **New group**, then **Cancel**. After 4 s the keyboard still shows, with no field on the screen. `dumpsys input_method` names the input of the closed sheet as `mServedView`. The same occurs after "Save", and after a press on a topic in the search of the help: the keyboard then covers the end of the help drawer. The back button closes it. `Keyboard.dismiss()` before the close of the search did not repair it.

Not run: a tablet, VoiceOver, and a logo whose file is gone.

**By hand on Android:** each part of the table that did not run.

**On Android, only a small part of the logo ran.** There, in dark: **Upload logo** offers the photo library and the documents and no camera, and **Reposition** opens "Frame your logo" with round corners. No picture was chosen or saved. The e2e spec `tests/e2e/org-branding.spec.ts` covers the web at both sizes. The dialog is the one of "The avatar", so its gestures ran there on iOS. By hand on iOS and Android, as an owner or an admin, in light and dark:

1. Open **Settings**, **Branding**, and touch **Upload logo**. Does the sheet offer the photo library and the documents, and no camera? Cancel each of the two. Nothing changes.
2. Choose a PNG with transparent parts from the documents. The dialog "Frame your logo" opens, and its frame has round corners and is no circle. Zoom and drag, then **Save**. Does the same part show in the section and in the More drawer, with the neutral surface of the frame behind it and not the color of the initials? On a tablet, also in the bar at the left.
3. Sign out. The sign-in page shows the logo with the same part.
4. **Reposition** opens the full picture with its frame. Turn the phone with the dialog open: the frame stays. Save.
5. **Upload logo** with a JPEG from the photo library. The new logo takes the place of the old one in the section and in the drawer, with no new start of the app.
6. Choose a file from the documents that is no picture but has the name `logo.png`. A message shows, and the logo stays.
7. Stop the server, and save a new logo. A message shows, the old logo stays, and the section shows "Your new logo is not saved." and **Try again**. Start the server and touch **Try again**: the new logo shows.
8. Save a new logo and open **About** at once. Go back to **Branding**: the new logo shows.
9. **Remove**: the initials show in the section, in the drawer and on the sign-in page.
10. Choose a photo of a wide-color camera that is a PNG (16 bits for a color). Does the logo go to the server? If it has more than 2 MB, the message "This logo is larger than 2 MB." shows before the dialog.
11. In light, look at the logo in the drawer and in the rail of a tablet while the server does not give the picture. The initials show, with no light edge around their color.

**iOS**, 2026-12-24. Step 1: the sheet is correct, the two cancels did not run. Step 2 ran with a JPEG of the photo library, not with a PNG. Step 3 works. Step 4 works, without the turn of the phone. In step 7, **Save** is off while the server does not answer. Steps 5, 6 and 8 to 11 did not run. On 2026-12-30, a PNG with transparent parts from the photo library, in the first step of the setup: the frame, the section and the More drawer show it on the neutral surface.

**Android**, 2026-12-24, in light, from the first step of the setup and not from **Branding**: a JPEG of the photo library opens "Frame your logo", and **Save** shows the logo in the step. It then shows in **Branding**, in the More drawer and on the sign-in page. The zoom, the drag and the steps 2 and 4 to 11 did not run.

### Two corrections after the run on iOS

**Run on iOS after the correction** (2026-12-24, `3d7bfe72`, simulator iPhone 17, iOS 26.5, debug binary). Step 1 works: three changes from the open drawer, one from **App terms** and two from the page of an app, and no `Live Query Error`. Step 2 works with eight servers. Its keyboard point ran on 2026-12-30: see the table "iOS again" above. The steps:

1. Install a package that has terms: see "The terms of a package" in `CONVERSION.md`. Sign in to two servers. Open **Settings**, **App terms**, then **More**, and touch the other server. The other server opens, and the log has no line with `Live Query Error`. Do the same from the page of an app, and back to the first server. The cause: the host of the sheets of the new server drew the open sheet of the old one again, and its reads started on the closed connection. `change-of-user.test.ts` proves it with a small sheet and the code for native, in a browser document. That the five lines of the log are the five reads of the drawer is from the code.
2. Save about ten servers. Open **Change server**, and scroll, in light and in dark. No text and no card shows behind the clock, and the area behind the clock has the color of the page. Touch the field: "Connect" still comes above the keyboard. Do the last point on Android too.

**Android**, 2026-12-24, eight servers: after a touch on the field, the field shows above the keyboard and "Connect" is below it. One scroll brings "Connect" above the keyboard, and one press on it works. The return key works too. Step 1 did not run as it is written. After this run, `PreAuthScreen` got the scroll of `KeyboardScrollView` on Android, which goes on until the hint and the button show.

**Android, a second run on the same day, with this correction** (`ferrobase dev`, the same emulator, eight servers). At first it did not work: the scroll came before the scroll view had its smaller size. From the source, there are two probable causes: a page at its end cannot scroll on before that, and the scroll view then starts a scroll of its own that ends when the field shows. The scroll now waits two frames. "Connect" then shows above the keyboard after one touch on the field (4 of 4 times), and one press on it works. In the form for the first owner, the button stayed behind the keyboard when the user went to the last field with the keyboard open. The scroll now also runs when another field gets the focus, and the button shows. The sign-in form shows its button too. The run on iOS is of 2026-12-30: see the table "iOS again" above.

### The setup steps

`tests/e2e/setup-steps.spec.ts` covers the web. **iOS** (2026-12-24, `3d7bfe72`, the same simulator): step 1 works. In step 2, the list of the accessibility elements is correct for "present step", "done" and "not done". The terms and a hidden app in the step **Apps**, the end page and a new start of the app work too. After this run, the moves between the steps changed to `openPage`, and the address of a step changed. **iOS again**, 2026-12-30, with these changes: each step, the state "skipped", the terms, a step of a package, a name of more than 255 characters, an address that is not valid, an invite with its link, the end page and **Open the app** work. **Continue** with a bad name that is above the visible part scrolls up to the name and opens the keyboard there (corrected and run on the same day; before, nothing told the user why the step stays). The form for the first owner and the sign-in form do the same for an empty field: they lock their inputs while they are busy, and a phone refuses the focus to a locked input, so the kit gives it after the lock (`useFieldFocus`). These two forms work on Android too (10 of 10 times, the same day). On Android, **Continue** with a bad name above the visible part did not run. VoiceOver did not run. Use a new server, as its owner:

1. In the first step, touch the field for the name. The keyboard opens. Can you scroll to **Continue**, and does one touch on it save the name and open the next step while the keyboard is open?
2. Read the list of the steps with VoiceOver and with TalkBack, or in the list of the accessibility elements. The present step is one element, with its name and "present step". Each other step has its name and "done", "skipped" or "not done".

**Android**, 2026-12-24, at `27fb668ec`: step 1 works. In step 2, the list has "present step", "done" and "not done". TalkBack and "skipped" did not run. These work too: the logo, the terms with **Not now**, a hidden app, an invite (the link shows, and the form is empty for the next person), **Skip this step**, the end page and **Open the app**. The change of the color did not run.

**Android with TalkBack**, a second run on the same day. A swipe goes from "Setup: step 1 of 3" to each step and then to the title. A double tap on **Apps** opens that step, and the frame is then on its title. A double tap clears the check of an app, and one on **Skip this step** opens the next open step. The list of the accessibility elements has "Apps, skipped". `adb` cannot read what TalkBack says, so a person must still listen. `input swipe` does not move its frame, but `adb emu event mouse` does.

**In a development build, the system back closed the app after "Continue" or "Skip this step" (corrected).** After the correction, back opened the step before on Android, two times after **Continue** and two times after **Skip this step** (`ferrobase dev`, 2026-12-24). Steps before the correction: on a new server, press **Continue** in **Organization** and in **Apps**, then the system back in **Team**. The start screen of the phone showed, and not the step before. It occurred 2 of 2 times, with `ferrobase dev`. The cause: One draws the app in `StrictMode`, and React then runs the effects of a new page two times in a development build. `useLandingRedirect` made its move from `next` two times, and One opens a page that is already open as the only page (see "A replace can lose the pages behind it"). `landing-redirect.test.ts` proves the correction. A release build runs each effect one time, so it does not have this fault. That is from the code: no release build ran on a device.

### Hidden apps

On Android, steps 2 to 5 ran only in part. Steps 2 to 6 need two packages with a page, and two devices: the owner on one, a member on the other. The results are below the steps.

1. As the owner, open Settings → **Apps**. With no package, the text is "No apps are installed." As an admin, there is no link **Apps**.
2. Touch the card of an app, at its edge also. The check goes at once. VoiceOver and TalkBack read the name of the app, "checkbox" and its state.
3. The member has a page of that app open. The page changes to "This app is turned off.", and the tab of the app goes. On Android, TalkBack says the text with no touch. iOS has no live regions, so VoiceOver says nothing by itself. Touch **Go to the start page**: the first open app shows.
4. On iOS, swipe from the left edge on "This app is turned off." Nothing breaks, and the pages of the app do not show.
5. Show the app again. The tab comes back for the member, and the page opens.
6. Close the app and open it again with a server that answers but holds the live connection. The apps show after about 2 seconds. With the server stopped, "The server does not answer" shows. Start the server: the app goes on by itself.

iOS, 2026-12-24, the member on the phone and the owner on the web, and the owner on the phone: steps 1 (as the owner, with apps), 2, 3, 4 and 5 work, and step 6 with the server stopped. A closed page that is open comes back by itself. VoiceOver did not run.

iOS, 2026-12-24, a second run, one device with the owner only: step 2 passed at the edge of the card, and the list has the name, "checkbox" and its state. Steps 4 and 5 passed, and in step 3 the text and **Go to the start page**, with the page opened after the app was hidden. Not run: step 1, and the change of a page that a member has open. Step 6 passed: the apps showed in about 2 seconds, and with the server stopped, "The server does not answer" showed.

Android, 2026-12-24: the start of step 6 ran, with the same result: with no server, "The server does not answer" shows. As the owner, a press on the card of an app in step 2 clears its check, and its tab goes at once. The list has the name and "checkbox" with its state. Steps 3 to 5 did not run.

### The terms of a package

**iOS**, 2026-12-24, two temporary packages: the prompt one time for each start, the review and the dialog with their buttons, `Not now`, `Decline`, `Agree`, long terms, a link that opens Safari, the waiting text of a member, an acceptance on the web that opens the page of the member with no reload, a new start after a decline, and new terms after a new start. All work, in light or in dark. Not run: `Decline` in the dialog, terms that the app cannot read, VoiceOver, a release binary.

**Android**, 2026-12-24, in light, the fixture package with terms: the dialog in the setup with **Not now**, then **Settings**, **App terms**, the dialog and **Agree**. The row changes from "Declined", which the seed of the fixture writes, to "Accepted". The dialog with **Not now** works in dark too. The prompt at a start, the review, **Decline** and a member did not run.

### Members, groups, labels and the profile

iOS, 2026-12-24, the device of "The run on iOS of 2026-12-24".

Android, 2026-12-24, the device of "The run on Android of 2026-12-24". These parts work: invite a person and **Withdraw invite**, a reset link, disable and enable a member, create a group, create and delete a label, and an emoji of the profile. "Another person changed this to …" shows below the name in the dialog of a group and below the limit in **Storage**, and the typed text stays. For both, the same person was signed in on the web. The other parts of the table did not run on Android.

**Open:** a refusal that comes after the user left the page. The server paused during a save in **Storage**, the user went back, and then the server stopped. The server had saved the limit before it stopped, so there was no refusal, and this run does not show what happens to one.

| Step | iOS |
|---|---|
| Invite a person, **Copy link**, **Withdraw invite** | works |
| The drawer of a member: the role, the access to an app, a reset link (with the proof), **Sign out everywhere**, disable, enable | works. The sign-in of the disabled person was refused |
| The drawer of a member with the server away | the actions are disabled, with a text |
| Groups: create, add a person, change, delete | works |
| Labels: create, change, delete with its question | works |
| Profile: the name saves with the return key, the color, an emoji by search | works |
| Profile: a photo of the library, a drag, a turn with the dialog open, **Save**, **Remove** | works |
| **Change email** | the note with the new address shows. No mail was sent |

### The audit log

**Not run on a device.** `tests/e2e/audit-log.spec.ts` covers the web at both sizes. By hand on iOS and Android, as an owner, with a second device of an admin:

1. Open **Settings**, **Audit log**. The rows scroll, and no row is wider than the screen. The times are in the time zone and the format of the phone.
2. Touch a change: it opens in place. Scroll it away and back: it is still open, and no other row is.
3. Type three characters in the search, then touch a row while the keyboard is open. The first touch opens the row.
4. **All types** opens a menu that scrolls when it is long. **All dates** opens a sheet with a calendar. Choose a day.
5. Leave the log open, and change a label on the other device. **Show new changes** comes at the bottom, above the tab bar, and no row moves. Touch it: the list goes to the top, with the new change.
6. Put the app in the background, change a label on the other device, and come back. The button comes.
7. **Sign-in events**: a sign-in of the phone has the name "App on iOS" or "App on Android". Open another screen, sign in on the other device as a member, and come back: the new event shows.
8. With VoiceOver and TalkBack: does the reader say that a row is open or closed, and does it say that new changes came? Touch **Show new changes**: does the cursor go to the list?

### The password, the second factor, the devices and the app passwords

The e2e specs `change-password`, `security-mfa`, `signed-in-devices` and `sign-in-security` cover the web at both sizes. The results of iOS and Android are below the steps. By hand on iOS and Android, as a user with a password and no authenticator app:

1. Sign in, and wait 11 minutes, so that the server asks for a proof. Open **Settings**, **Security**, **Change password**. The first field has the focus, and the keyboard is open. Type a new password two times and touch **Change password**. The proof opens above the sheet. Close it: the sheet stays with the two passwords, and the keyboard opens again. Send it again and give the password: the sheet closes and the note shows.
2. Does the password manager of the phone offer to save the new password, and not the text of another field?
3. **Set up an authenticator app** with an authenticator app on the same phone: hold the key, copy it, go to the other app and come back. The setup is still there. Type the code: the 10 codes show. Does **Copy codes** put all of them on the clipboard?
4. Start again with another user. With the key on the screen, open another tab of the app, then come back to **Security**: the key is gone. Do the same with the recovery codes.
5. With the keyboard open in the field **Code**, are the field and **Turn on** above the keyboard?
6. **Signed-in devices** names the phone "App on iOS" or "App on Android", with "This device". Sign in on a browser too, then touch **Sign out** beside it: the row goes, and the browser shows the sign-in form.
7. End the session of the phone from the browser, with the app in the background. Bring the app to the front: it shows the sign-in form.
8. **Create an app password**, **Copy password**, **Done**. Paste it into a mail or calendar app. **Security** then shows "last used". **Revoke** it: that app cannot sign in.
9. With VoiceOver and TalkBack: after **Sign out** of a device, **I saved my codes** and **Turn off**, does the cursor go to the section, and not to the top of the page?
10. As the person who manages the server: **Sign-in security**, touch the switch. Does the reader say its name and its state, and the state again after the change?
11. **Passed on iOS on 2026-12-30, without VoiceOver ("The iOS run of 2026-12-30"). Owed on Android.** Sign in as one user on two phones. On the first one: **Signed-in devices**, **Sign out everywhere**, and again in the dialog. The first phone shows the sign-in form with "You are signed out on each device.", and the second one shows the sign-in form. Does the reader say the text? Then sign in on both again, open the dialog on the first one, and stop the network of its computer (not the airplane mode, which disables the button) directly before the press. The form shows at once and says that the server did not confirm yet that the other devices are signed out. After about 30 seconds it says that the other devices can still be signed in, and the second phone is still signed in. It takes about 60 seconds when the token of the app was old, because the app then asks for a new one first. Does the reader say both texts?

The run on iOS is of 2026-12-24, on the device and with the plain bundle of "The run on iOS of 2026-12-24". A script made the codes from the shown key, and a second client signed in over HTTP with the name of a browser.

| Step | iOS |
|---|---|
| 1 | passed. A wrong password in the proof shows "That password is not correct." In the bundle of `ferrobase dev`, the proof loses the focus: see the faults |
| 2 | After the change of the password, no question to save it showed (two times). After a sign-in, iOS asked "Save Password?". A person must look on a real phone |
| 3 | passed, with the start screen in place of another app. A wrong code shows a message |
| 4 | passed, with the same user |
| 5 | passed |
| 6 | passed. The row of a new session shows after a return to the app or to the screen, not live. The session of the second client ended |
| 7 | passed |
| 8 | create, copy, **Done** and **Revoke** passed. "Last used" and the refused sign-in: not possible, no mail or calendar service uses the password yet |
| 9 | not possible on a simulator |
| 10 | The list has the name, and the value 0, then 1 after the change. VoiceOver: not possible on a simulator |

Also passed: the sign-in with a code, **Turn off**, and the look of Security in light and dark and of Sign-in security in light and dark.

Android, 2026-12-24, with the plain bundle of "The run on Android of 2026-12-24", and the codes and the second client made in the same way:

| Step | Android |
|---|---|
| 1 | passed. A wrong password in the proof: not run |
| 2 | not examined |
| 3 | A hold selects one group of the key, and the menu has **Copy** and **Select all**. The setup is still there after the start screen. The 10 codes show, and **Copy codes** shows "Copied". The content of the clipboard was not read |
| 4 | passed, with the same user. The panel of the Android clipboard covers a part of the tab bar for some seconds after a copy, and a press there opens Quick Share |
| 5 | **failed**: the field is above the keyboard, but **Turn on** is not. The return key works |
| 6 | The row goes. The end of the session on the second client was not examined |
| 7 | passed |
| 8 | create, copy, **Done** and **Revoke** passed. The rest: as on iOS |
| 9 | not run: TalkBack did not run |
| 10 | The list has a switch with its name and its state "off". The change was not run |

## The shell

- **Date:** 2026-12-22. **Ferrobase commit:** `9ac16922`. **iOS:** simulator iPhone 17, iOS 26.5. **Android:** emulator with API 37. Debug binaries, with the bundle of `ferrobase dev`. A script pressed and typed.
- A temporary package with a rail entry, two pages and one settings screen gave the shell something to show. A temporary page of the app had a sidebar, a stack, a menu and a sheet with an input. Neither is in the repo.

| Step | iOS | Android |
|---|---|---|
| Sign in: the start page of the first package opens, with the tab bar | works | works |
| More drawer: the settings, the servers, the sign-out | works | works |
| Settings, a settings screen of a package, back with its control | works | works |
| Back with the swipe (iOS) or the system back (Android) in the settings and in a stack beside a sidebar | works, after a repair | works |
| Sidebar drawer: opens from a button, closes with a press beside it (iOS) or the system back (Android) | works | works, after a repair |
| Sidebar drawer: opens with a swipe from the left edge | works | not possible: the system takes the swipe as "back" |
| Theme light and dark, from the settings. A choice on one device shows on the other at once | works, after a repair | works, after a repair |
| Menu with the keyboard open: hangs from the top edge, no row is covered | works | works |
| Sheet with an input and the keyboard open: moves above the keyboard | works | works |
| `tinycld://a/settings` with the app closed, three times | 3 of 3 | 2 of 3 showed the page after 12 s. The other one still showed the loading frame when the picture was taken |
| The server stops: the notice names the server, also above an open sheet | not run | works |
| Sign out: the form shows, in the theme of the device | works | works |

Three repairs were necessary:

- **The text of the status bar was dark on a dark page** when the user chose another theme than the device has. `ThemedStatusBar` sets it on Android, and the `statusBarStyle` of `PageStack` on iOS.
- **On iOS, the swipe from the left edge opened the sidebar in place of going back.** The edge area of the drawer now takes no touch when the stack has a page behind the one on the screen (`use-has-page-behind.ts`).
- **The system back of Android left the page below an open sidebar drawer.** The drawer is now a layer, so back and Escape close it.

**Icons with `css-select` 7.** `pnpm-workspace.yaml` puts version 7.0.0 below `react-native-svg`. After that change, on 2026-12-22, the same debug binaries ran with a new bundle of `ferrobase dev`. The icons of the sign-in form, the More drawer, the settings and the page of the servers show on both platforms, and the picture on the page of the servers also. The screenshots are `ios-20` to `ios-25` and `android-20` to `android-25` in `native-trial-shots/task17/` of the lane, not in this repo.

**Back from the page of the servers** (`/a/settings`, More, "Add server", `/a/connect`), on 2026-12-22:

| Way back | iOS | Android |
|---|---|---|
| The "Back" control of the page | goes to the landing page, no error on the screen | goes to the landing page, no error on the screen |
| The system back | the swipe from the left edge does nothing: the page stays | goes to the landing page, no error on the screen |

"Goes to the landing page" in the table comes from the code and the web run. On that date, the screen of the device did not show it. On Android, on 2026-12-24, the "Back" control showed it: from **Servers**, "Add server" and "Back", the page of the first app opened, and not **Servers**. The device did show the other results: no error, and a swipe that does nothing.

**The root stack corrects this** (2027-01-01, iOS simulator and Android emulator, `ferrobase dev`). From a nested settings page to `/a/connect`, the "Back" control, the swipe of iOS and the system back of Android return to the page before. Also seen:

- A deep link, cold and warm, opens `/a/...` and `/p/...`, with and without a user.
- After a switch of the app in the tab bar, the swipe from the left edge does not go back to the app before (iOS).
- After a sign-out, the sign-in form shows. After a removal of the current server, the list of servers shows, and the swipe opens no page (iOS).
- The status bar is readable in light and in dark (iOS).
- **A development build:** the warning about `ONE_SERVER_URL` is over the tab bar after each cold start, and takes the first press there. Close it before you test the tab bar.

**A replace can lose the pages behind it (native, also in a release build).** This is a fault of One 2.24.0, from its source: `linkTo` in `src/router/router.ts` and `getNativeStackReplaceAction.ts`. A `replace` opens its page as the only page of the app in three cases:

- **The module of the page did not load yet since the start of the app.** One tests this itself (`linkToColdRoute.test.ts`). A trial of that source, with its native target in a document of a test, showed it, and an Android emulator did with `ferrobase dev`: see the first row of the table. This case does not occur for `useLandingRedirect` now: it loads the module of the page before it moves. One exception, from the source and only in a development build: One forgets a module 500 ms after its load when no page uses it, so the case can occur for a user who leaves in the wait and comes back later. `landing-redirect-native.test.ts` proves it with the real source of One, and an Android emulator showed it. For each other `replace`, the case stays.
- **The page is already open, also with another query.** So a move must not run two times. The trial showed it, and a device did in a development build: see "The setup steps".
- **The move goes into or out of `/a`, `/a/settings` or `/a/help`,** from or to a page that is not in one of them. These pages are in the group `(app)`. This is on each such move, and from the source only.

After that, the system back of Android closes the app. On iOS, the swipe has nothing to go back to. `push` and `navigate` do not have the fault, and the web does not have it. A patch of One is a decision of the owner, so the fault of One stays. The places in the app that replace a page:

| Place | What is behind it |
|---|---|
| **The start page of a package, with `useLandingRedirect`** | **The app that the user came from.** Corrected. Before the correction, the first press on a tab opened the start page, and that page replaced itself with a page that did not load yet. Seen on Android on 2026-12-24 with `ferrobase dev` and temporary code in a fixture package: back closed the app at the first visit, and opened the app before at the second. After the correction, back opened the app before at the first visit too (2 of 2 starts). iOS and a release build did not run. On that day, no package in this repo has such a start page yet |
| `/` (`Landing`) | At the start of the app, nothing |
| `/a` (`Landing`) | After "Go to the start page", the logo of the rail or a press that leaves the terms: the page of that press. It is lost on each move to an app |
| `/a/setup/next`, and a step that is hidden or not known | The step before. It stays: all steps are one page, which loaded already |
| The end of the setup, and `/a/setup/<step>` for a user who is not an admin, to `/a` | The steps, or the page of the link |
| `/a/setup` when the server has an owner (`Redirect`) | Usually nothing |
| `AuthGate`, a switch or a disconnect of a server | Pages of another server, or of a user who is signed out. The user must not go back to them |
| The current server in the list of `/a/connect` | The app of the same user. A public page already took away the state of the private page, so Back could open only the landing page |
| "Continue as …", "Close" and "Cancel" on a page of a link | The same |
| `LateLink`: a link that came late, or that opens again | The page that opened before the link |
| Close of a rule that a notification opened (`RulesScreen`) | The page that the user came from. Corrected: **Close** now takes only the param away, with `replaceParams` of its navigation, and replaces no page. No device ran the correction yet. Before it, this was the second case on each close. Seen on Android on 2026-12-24, with the address of a rule that does not exist: after **Close**, back closed the app. With no rule in the address, back opened the app before |
| `useNavigateBack` and "Back" of `/a/connect`, with no page to go back to | Nothing |

The moves of the third case, the most frequent first. The order is an estimate from the code, and nobody measured it. The tabs and the links to the settings and the help open a page with `push` or `navigate`, so they are not in this list:

1. A press on the logo of the rail (tablet), from `/a` to the first app.
2. "Go to the start page" of an app that is turned off, from `/a` to the first app.
3. A press that leaves the terms of an app with no decision, from `/a` to the first app.
4. The start of the app when no app shows, or when an owner must decide on terms, from `/` to a page of the settings. Nothing is behind it.
5. The end of the setup, from `/a/setup/done` to `/a`, and then to the first app. One time for each server.
6. "Disconnect", from `/a/settings/servers` to `/a/connect`. The pages behind are of the server that goes.
7. `AuthGate`, from a page of `(app)` to `/a/connect` or `/a/setup`. The user must not go back to the pages behind.
8. `/a/setup/<step>` for a user who is not an admin, to `/a`. Only from a link or a typed address.

A feature lane that needs the page before can use `useLandingRedirect` in the start page of its package. With another `replace` it must open the last page itself with `openPage`, and not the start page.

**Not run:** a real phone, a release binary, a tablet or a phone in landscape, a change of the theme of the device while the app runs, the notice on iOS, and the return of the connection on a device: `ferrobase dev` loads the app again when it starts. The e2e specs test the last one on web.

## Crypto on a device

`yjs` makes random client ids, an update and an awareness message on both platforms. `globalThis.crypto` is an object, and `getRandomValues` is a function. `globalThis.crypto.subtle` is also an object: One adds `subtle` with `digest` only (`src/platform/crypto/digest.ts`). So a check for `crypto.subtle` does not show that encryption is there.

## Images

- With the same `cacheKey` and another URL, both platforms show the cached image. On iOS the image also stays after a new start.
- iOS: an animated GIF and WebP load with `loadImage` and with the image loader form.
- Android: `loadImage` refuses both, with `Requested Image is not a Bitmap!`. The image loader form shows both, and they move. The image component must use the image loader form for them.

## Markdown

- **Date:** 2026-12-23. **Ferrobase commit:** `b2088dee`. **iOS:** simulator iPhone 17 Pro, iOS 26.5, with a release binary. **Android:** emulator with API 37, debug binary, the bundle of `ferrobase dev`, the same two pages.
- A temporary page showed a temporary help topic with `MarkdownRenderer` of core, and below it two short texts with the sizes of a comment and of a description. A second page showed the lists, the tasks, the italic links and the text with open marks. None of them is in the repo.
- The first page ran in light before the repair of the lists, and in dark after it. The second page ran in light and in dark with the code after all repairs.

| Point | iOS, light and dark | Android, light and dark |
|---|---|---|
| Six levels of headings, bold, italic, deleted text, a code span, a quote, a line | works | works |
| A table with shortcuts: the first column has a fifth of the width. A table with three columns and their alignment. No table scrolls sideways | works | works. The narrow first column breaks a long word: "Double-cli", "ck" |
| Lists in lists, three levels, and a list with empty lines between its items, also with a heading first in an item | works, after a repair: the number was above its line | works |
| A list of twelve items | works: each number is on the line of its text, and the texts start at the same place | works, the same |
| A list of tasks, also in another list and with empty lines | works: the box shows, and its text for a screen reader is "Done" or "Not done". The box of an open task is a little smaller | the box shows. Its text for a screen reader was not read |
| A link in italic text, and an italic text in a link | italic | italic |
| A text of 15 KB with 5000 open `*` | shows at once, as plain text | shows as plain text, in light. The time was not looked at |
| A new text with the same image first, and a new function for `onLinkPress` | the image does not load again, and a new function does not parse the text again | not run |
| A link to a path below `/api/`, and one with `#token=` | Safari opens the address of the server. It works again on 2026-12-24 | not run |
| A code block with a long line | the scroll sideways works, and the page stays (2026-12-24) | shows, and its end is out of sight. The scroll sideways was not run |
| An image of the topic, with its dark version in dark. An image in a comment with a largest height | works | the images show, and the largest height works (in light). Both versions were the same picture, so the choice of the dark one is not tested |
| The app is dark and the device is light | works: each color is from the theme of the app | works |
| A link to a topic, to a page of the app and to a web address. An image that is a link | works: the topic is in the store of the help, the page opens, and Safari opens | the three links work, with Chrome. The image did not run |
| A link with `javascript:`, and one to `#section` | nothing opens | nothing opens for `javascript:`. The other did not run |
| A long press on a text | "Copy" shows | not run |
| The elements for a screen reader: headings, links with their text, an image with its text, and no element for an image without one | read from the list of the elements, not with VoiceOver | "topic link" is an element of its own, a button. The rest was not read |

- The image of `react-native-marked` asks for the size of the picture again after each answer, with no end. Core draws its own. An SVG picture with no largest height still uses the component of the library, and did not run.
- **By hand on Android:** each part of the table that did not run. Also check with TalkBack that it reads each link in a paragraph.
- **On web it works since `2e5c2431` (G79),** and the help shows it. `tests/e2e/help-markdown.spec.ts` covers it. On 2026-12-23, the page and the drawer were looked at in Chromium, in light and in dark, at 1280 and at 390 px.
- **On iOS, seen on 2026-12-24 in light and dark** (simulator iPhone 17, iOS 26.5, debug binary, the bundle of `ferrobase dev`), because it changed after the run above:
  - A picture of another server does not load, and its text shows in its place. A server that logs each request got none. With no text, nothing shows. When the picture is a link, its text is the link.
  - The pictures of a topic show.
  - A heading of the first two levels has one line below it, also with a link in the heading.
  - A table and a code block have a space above them. A quote has the color of the text around it.
- **By hand on Android:** the same points. **On both platforms:** the pictures of a topic in a release binary, which did not run.

## The help

The e2e spec `tests/e2e/help.spec.ts` covers the web at both sizes.

**iOS**, 2026-12-24, simulator iPhone 17, iOS 26.5, debug binary, the bundle of `ferrobase dev`, a phone in dark: steps 1, 2 and 3 below work. Step 4 works with the X and with a swipe to the right. Step 5: a link to a topic opens the drawer from a help page, and a link to a page opens the page. A link in the drawer itself did not run. Steps 6 to 9 did not run.

**Android**, 2026-12-23, emulator with API 37, a phone in dark, debug binary:

| Step below | Result |
|---|---|
| 1. The hub from "Read all help", the search for `QR`, and the topic | works: one topic found, its text shows and scrolls to its end |
| 2. The system back from the topic | works: the word and the found topic are still there. The control of the page was not pressed |
| 3. The drawer from Servers | works: full width, below the status bar. The text scrolls, the title and "Read all help" stay |
| 4. Close the drawer | works with the X, the system back and a swipe to the right |
| 5 to 7 | not run |
| 8. The search, from a temporary page with `HelpSearchButton` | works: the last row shows above the keyboard, and one touch opens the topic. The keyboard then stays open: see "The settings and the organization" |
| 9. The screen reader | **not correct (open):** with the drawer open, the list of the accessibility elements also has the page below it, such as "Add server" and the tab bar. The question of "Remove server" does the same. So TalkBack can probably leave them. TalkBack itself did not run |

**By hand on iOS and Android,** on a phone and on a tablet, in light and dark:

1. Open **More**, then **Help**. On a tablet, select the question mark in the bar at the left. Search for a word that is only in the text of a topic, such as `QR`. Open the topic. Is its text drawn, and does it scroll to its end?
2. Go back with the control and with the back of the system. Does the list of the found topics show again?
3. Open **Settings**, **Servers**, and touch the question mark beside the title. Does the drawer open over the full width of the phone, below the status bar and above the home indicator? Does its text scroll while its title and **Read all help** stay?
4. Close the drawer with the X, with a swipe to the right, with the back of the system on Android, and with a touch beside it on a tablet.
5. Touch a link to another topic in the text. The drawer shows that topic. Touch a link to a page of the app. The page opens, and the drawer closes.
6. Turn the airplane mode on, and open a topic that you did not open before. It must show, because the app has each text.
7. On an iPad with a keyboard, press ⌘/. The search opens with the cursor in its field. Type a word at once: is the first letter there? Use the arrow keys, Enter, Escape, and ⌘/ to close. **The arrow keys are the largest risk:** the field must send `ArrowUp` and `ArrowDown` in `onKeyPress`. If it does not, write it in this file. A touch on a row works without them.
8. Open the search on a phone. No screen of core has `HelpSearchButton` yet, so use a package that has it. Can you scroll to the last row above the keyboard? Does one touch on a row open the topic while the keyboard shows?
9. With VoiceOver and with TalkBack: the reader stays in the drawer and in the search, reads the title of the drawer, reads each row as a button, and finds **Close**.

## A rendered document on Android

`HtmlSurface` shows a document that the server makes from the file of a user. On Android, it is in a sandboxed frame in the page of the web view (`surface-shell.ts`), and the policy of that page lets the frame load no address. The spec `tests/e2e/surface-shell.spec.ts` proves this in Chromium 156, and the run below on a device.

**The run:** 2026-12-24, 05:00 to 05:47, on the emulator `tinycld_task13` with Android 17 (`sdk_gphone16k_arm64`), the web view `com.google.android.webview` 145.0.7632.218, and the debug binary 3.3.0 with the fingerprint `197e67fb4a73ba25ab7e`. No document loaded an address. The only four loads were those of the control in step 6.

**The second run:** the same day, 06:44 to 06:51, on the same emulator with the same binary, and the app at `c5bb1d161`. It did steps 5, 7, 10 and 14, and TalkBack at the sentence of step 14. No document loaded an address.

**Prepare the run, on the Android emulator, with the debug binary.** A release binary can refuse `http`, and then the control of step 6 has no request.

1. `ferrobase dev` refuses `html-surface.js` to the frame (G117 in `FERROBASE-GAPS.md`). So start a small proxy that gives that file without the header `Cross-Origin-Resource-Policy` and sends no `Sec-Fetch-Site`. For the run only, give its address to the document as `origin`.
2. For the run only: make a page with a `ScrollView`. In it, put 20 lines of text, an `HtmlSurface` with `ariaLabel="Report"`, and 20 more lines.
3. Start a small server on port 9999 that writes the path and the `User-Agent` of each request in a log, and run `adb reverse tcp:9999 tcp:9999`. The `User-Agent` of the web view has `; wv`, and that of the browser does not. Give each link its own path, such as `http://127.0.0.1:9999/link-1`.
4. The document has these links, each as a block 40 points high:
   - `<a href="…">` with no `target`, and one with `target="_self"`. Then one with `target="_top"`, and one with `target="_blank"`.
   - An `<a>` around a `<rect>` in an `<svg>`, with `href`, and one with `xlink:href`.
   - An `<a>` with no address in an `<svg>`, with `<animate attributeName="href" values="…;…" dur="1s" repeatCount="indefinite" />`.
   - An `<svg>` with a `<use>` of an `<a>`.
   - An `<a>` in an `<mtext>` in a `<math>`.
   - A `<form action="…">` with a button.
   - An `<a>` with an `intent:` address, and one with the scheme of another app, such as `tel:`.
   - An `<a download>`. The download listener of the library does not ask the app.
5. Add a button to the page that makes the app busy in one block of 6 s: `const end = Date.now() + 6000; while (Date.now() < end) {}`. Press the link 0.7 s after its start. Short blocks do not prove a thing: between two of them the app can answer.
6. Write the version of the web view here: `adb shell dumpsys webviewupdate`.

| Step | Correct result | Android |
|---|---|---|
| 1. Open the page | The document shows. If it is empty, look first if the library asked about `about:srcdoc` in `onShouldStartLoadWithRequest` | Correct. The library did not ask |
| 2. The height | The document has its full height with no scroll bar, and the lines of the page come directly after it. If the height stays at 120 points, look at the `url` of the messages: it must be `null` or `about:blank` | Correct. The `url` is `null` |
| 3. Press each link with the app free | A link with `http` opens the browser one time, and the document stays. The log has no line with `; wv`. The form does nothing, and nothing is downloaded | Correct. Core opens nothing for `intent:` and `tel:`. The link with `<animate>` and the copy of `<use>` open nothing: their address is in no attribute of the pressed part, and the script stops the press. The console says "Blocked form submission" |
| 4. Make the app busy. Press each link, one in each block | The document stays. **The log has no line with `; wv`.** The browser can open late, when the app answers. Nothing is downloaded | Correct, as step 3, after the end of the block |
| 5. The same with no script: change the address of `html-surface.js` in `surface-document.ts` to a wrong one, for the run only. **Open the page again before each press:** the first press can put an error page in place of the document. **Press in the 3 s before the sentence of step 14, and prove each press:** a line in the console of the web view (`adb logcat`), or an error page in the frame. A press with no proof counts as not done | The log has no request. No browser and no other app opens, also for `intent:`, and nothing is downloaded. An empty place or an error of the web view in place of the document is permitted: the policy stopped the load | Correct for 13 kinds. In the same frame, `intent:`, `tel:` and the download: "Webpage not available" in the frame, and "Framing … violates" with `frame-src 'none'` in the console. `_blank` and no `target`: "Blocked opening". `_top`: "Unsafe attempt to initiate navigation". The second run did no `target`, `_top`, `_blank` and the form again, with the app busy too. The console had each press |
| 6. The control for steps 4 and 5: with the wrong address of step 5, give `page` to the web view on Android too, and not `surfaceShell(…)`. Make the app busy, and press the link with `target="_self"` | The log **has** a line with `; wv`. If it has none, the app was not busy or the press did not arrive, and steps 4 and 5 prove nothing | Correct. The request with `; wv` came 5 s before the app was free, and `<a download>` saved a file. So the frame is what stops steps 4 and 5 |
| 7. With a mouse, press a link with the middle button. With a keyboard, press ⌃ and Enter on a link. Do it with step 5 too | The log has no request of the web view | Correct. With the script, the link opens one time in the browser. With no script, nothing opens. In the second run the console had both presses, on a link with `_self` |
| 8. A document that is cut: `.a { height: calc(100vh + 600px) }`, with a text at its end. Not `300vh`: it grows to the limit of 100,000 points | It scrolls to its end in its frame, and then the page scrolls. Compare with the page as in step 6: did the frame change it? | Correct, and the same with no frame. A document with `vh` grows with each touch, also with no frame |
| 9. Two fingers make the document larger | The same as with the page as in step 6 | Correct |
| 10. End the process of the web view: open `chrome://crash` in it, for the run only. `kill -9` needs `adb root` | The document comes again. After the third time, the sentence "The document could not be shown." is in its place, and the app stays | Correct with `chrome://crash` in the first run. After it, the views got a new rule (see "When the frame cannot work"). With that rule, the document came again after one end and after two. **The third end is not proved on a device with that rule:** a unit test has it. A debug binary makes each view two times in React, so count the ends in the log, and not the views. Not done with `kill` |
| 11. An image of the server, and one of `http://127.0.0.1:9999` | The first one shows. For the second one, the sentence "Some images are not shown." shows, and the log has no request | Correct |
| 12. TalkBack, with a swipe to the right for each part. **Start the app again before, and make no text dump (`uiautomator dump`) in that start:** see below | It goes into the document, stops at the heading, the text and each link, and goes on after the document | Correct. Before the heading, it stops two times on the full document. In the tree of the accessibility, the first of these has the name "Report", and the web view and the frame have none. What it says was not heard. In the second run, TalkBack asked for speech 10 ms after the sentence of step 14 came, and its cursor stayed where it was. The log does not have the words, and the speech engine of the emulator gave an error for each text |
| 13. A document of some MB | It shows, and it scrolls to its end | 4 MB shows and scrolls. The end was not reached |
| 14. A document that says nothing: the wrong address of step 5, and no press | 3 s after the end of the load, "This document cannot be shown here. Download it, or open it in a browser." is in its place. With the right address, the document stays, also one of 4 MB | Correct, with one timer of 3 s. The code now has three steps of 1 s (`use-silence.ts`), and these did not run on a device. The sentence came 3.0 s after the end of the load. **Try again** is 91 x 44 points: with no network, the sentence came again, and with the network the document came. The document stayed with 4 MB, below the screen, with an image or the script 5 s late, with the app in the background, and with the app busy for 6 s. A second document in the same place showed too, also with the script 5 s late |

On iOS, one check with VoiceOver: it says "Report" for the document, and reads its text and each link. Not done.

After the run, undo the changes for the run.

**The rule for all lanes: make no text dump (`uiautomator dump`) before a TalkBack run in the same start of the app. A tool that reads the screen with a dump counts too.** A text dump breaks TalkBack in the web view. After `uiautomator dump` in the same start of the app, TalkBack stops before the document or on it, and does not go past it. With no dump, it goes through. This was the same with the name on the web view (`accessibilityLabel`) and with the name in the `title` of the frame, with a new start for each case. With the `title`, no part of the tree had the name. So the name stays on the web view.

**When the frame cannot work.** The text of the document is only in the `srcdoc` of the frame, so with no frame there is no document. The rule for all cases, on iOS and on web too: each view must hear the height from its own document, with the key, by 3 s after the end of its load. If not, the sentence of step 14 is in its place, with **Try again**, which makes a new view. Each new document and each ended process gives a new view with its own time, so a view cannot remove the next one.

| Case | What the user sees |
|---|---|
| The web view knows no `srcdoc` (before version 37) | An empty place, then the sentence |
| The script of the page around the frame does not run | The document, 120 points high and with dead links, then the sentence |
| `html-surface.js` does not come (offline, an error of the server, `ferrobase dev`), or the web view is too old for it (before version 80) | The same |
| The server does not end its answer for `html-surface.js` | An empty place until the web view stops the request, then the sentence |
| The process of the web view ends | The document again, or the sentence when it says nothing this time. After the third time, "The document could not be shown." |

In the second and third case, the document can have links that work in the time before the sentence. On Android, the document is in its frame, so it cannot load an address. On iOS there is no such frame, and the app refuses the load (`onShouldStartLoadWithRequest`). On web, the policy of the page of the app permits no other site in a frame, but the page of `ferrobase dev` has no policy. Measured on Android in the second run: `onLoadEnd` comes at the end of the load of the page with its frame, its images and its script, and also when the script does not come. A server that does not end its answer, and an old web view, were not tried.

**What the web view must have, from the documentation and not measured:** the minimum API of the app is 24, and the system updates the web view by itself. The frame, its sandbox and the policy need version 40 or later: `srcdoc` 37, `frame-src` 25, `sandbox` 5, `form-action` and `base-uri` 40. `html-surface.js` needs version 80 (`??`). No old version was tried.

**A document that says nothing on iOS.** Not done: unit tests have it. On iOS the document is the page of the web view itself, with no frame around it. From the source of the library, `onLoadEnd` comes after `didFinishNavigation`, and after an error of the load. Use the page of "Prepare the run", with `ferrobase serve` or with the proxy.

1. Open a document of some lines, one of 4 MB, and one with an image that comes 5 s late. Each one stays, with its full height, for 10 s.
2. Open a document, and go to the home screen at once. Come back after 30 s. The document shows, and no sentence, also not for a moment. Do it five times, and one time with the device locked.
3. For the run only, change the address of `html-surface.js` in `surface-document.ts` to a wrong one. The document is 120 points high. 3 s after the end of its load, the sentence of step 14 is in its place. With VoiceOver on, the sentence is spoken with no touch.
4. Undo the change of step 3, and stop the way to the server after the page with the document is there. Open the document: the sentence comes. Touch **Try again** with no network: the sentence comes again. Touch it with the network: the document shows with its full height.

## Drag and drop on the web

- **Drag and drop works on the web since `27adc964` (G52).** The web build runs the worklets transform, as the native build does. An app with Reanimated must have `react-native-worklets` in `package.json`, or the build stops with `web_transform`.
- **Date:** 2026-12-22. The screen: a `SortableList` with four rows and `SortableDragHandle`, below `GestureHandlerRootView` and `DraxProvider`, in Chromium at 1280 and at 390 px. The mouse took row one by its handle and moved it 135 px down.
- The result is the same in `ferrobase dev` and in `ferrobase build`, at both widths. The copy of the row follows the pointer, and rows two and three move up. After the release, the order is two, three, one, four, and each row is at its place.
- The e2e test is `tests/e2e/app-order.spec.ts`: the order of the apps, with the fixture packages.

## Underlined text on Android

- With React Native 0.88.0, `underline` and `line-through` can go away when the screen renders again after its first render. The theme and the color of the line have no effect. Selectable text keeps its line.
- **Cause:** a defect of React Native, which 0.89.0 corrects (commit `7b6e7909b1`, "Draw text decorations after a text update that did not change the view's frame"). There is no workaround in our code.
- Until the pin has React Native 0.89, do not make an underline the only sign of a link.

## The web view that moves (G22)

A web view with a text field, in `One.UI.Portal`. The text `abc` is typed, the view moves to another host, and then `xyz` is typed.

| | iOS | Android |
|---|---|---|
| Page loaded again | no | no |
| Text `abc` stays | yes | yes |
| Focus in the page | lost (`blur`, `document.hasFocus()` is false) | lost, the same |
| Keyboard | closes | stays open, but its text goes nowhere |
| `xyz` arrives | no | no |

G22 stays open. The interim of the app: 50 ms after the move, call `requestFocus()` of the web view, and `blur()` and `focus()` of the field in the page. With it, `xyz` arrives on both platforms, and the caret stays at the end of the text. This first test had one plain text field.

### The rich text editor

- **Date:** 2026-12-23. An iPhone 17 simulator with iOS 26.5, and an emulator with API 37. The debug binary of each, with `ferrobase dev`.
- **The screen:** a trial screen, now removed, with two notes and one reply in `EditorScrollView`. A script typed the text: Maestro on iOS, `adb shell input` on Android.
- **The commit:** no output of the iOS run records it.

| Test | iOS | Android |
|---|---|---|
| The first press starts the edit, the keyboard opens, and the caret is near the press | yes | yes |
| Type in note 1, move to note 2, type, and move back: all texts are there, with the bold text, the list and the table | yes | yes |
| Each text is saved to its own record | yes | yes |
| Keys during a move | the keys of about 200 ms are lost. None went to the wrong note | the same, but more than 500 ms at a machine load of 460. **On 2026-12-24, two keys went into another input of the screen**, see the open defect below |
| The toolbar: bold, bullet list, link | yes | yes |
| Text after "Apply" of the link dialog goes into the link, and the keyboard is open | yes | yes |
| The list of a trigger is at the caret, and a press picks a name | yes | yes |
| The caret stays above the keyboard at the lower end of the screen | yes | yes |
| Dark theme, and a change of the theme during an edit | yes | yes |
| The process of the page stops: the text that is not saved comes back, and one press continues the edit | yes | yes |
| The process of the page stops, and the edit goes to another note before the page is back: the text of the first note is saved | yes | yes |
| The process of the page stops, and the note is saved before the page is back | yes | yes |
| A reply that is sent, and the next draft | yes | yes |
| A press outside the text | the edit stays open | the edit stays open |
| A press on a link in a text that is only read, also while the JS thread is busy for 6 s | opens in the browser, and the page stays | the same |
| The key that closes the keyboard (the check mark on iOS, the back button on Android) | the keyboard closes, and the edit stays open | the same; a second back button leaves the page, and a reply stays as a draft |

**Not run:** the action `Edit: <name>` with a screen reader, an image with a signed address, a document that two users edit, a release binary, and a real phone.

**A second run, on iOS only**, on the same date and simulator, with the copy of the text on the device. Maestro typed the text. The tests of this table did not run on Android. The steps of "The files of the drafts" ran on both.

| Test | Result on iOS |
|---|---|
| The first press opens the keyboard, and the text arrives | yes |
| The process of the app is stopped in an open edit, and the app starts again | the saved text shows with the row "You have text that is not saved.", and "Continue" gives the text back with the keyboard open |
| A key, then at once the home screen, then the process is stopped | the last key is in the text |
| Three texts that are not saved: two records and a reply | each is there after the start |
| A sign-out in an open edit, and a sign-in as another user, then as the first one | no text and no row |
| A save, and a new start of the app | the saved text, and no row |
| Type in note 1, move to note 2, type, and move back | all texts are there |
| Text after "Apply" of the link dialog | goes into the link |
| A Reply button moves the editor while the keyboard is open | the text arrives in the reply |
| A sheet opens over the edit and closes again | the editor does not move, the keyboard stays, and the text arrives |
| The phone turns to the wide layout and back | the editor does not move, and the text arrives |
| The page of a feature with an image node in the line | the image is in the line, the text arrives, and the Markdown is `one ![Cat](…) two` |
| A message is on its way, the process stops, and the app starts again | the closed box has the row "You have a message that was perhaps not sent.", and "Continue" gives the message back |
| `dropSurfaceDraft` of an open edit, and then another text takes the editor | no text and no row, also after a new start |

On iOS, a restart of the JavaScript (`DevSettings.reload()`) in the middle of typing kept the last text; the same on Android, and a real update of the app with an open edit, did not run.

**`One.Storage` removes a value later from its file.** `removeItem` adds a line to `storage.log`, and the old bytes stay in the file of the app until the storage writes the file again, when it is full. So `storage.log` has only the names of the files of the drafts, see below.

### The files of the drafts

G104: the text of a draft is in a file of its own, in the folder `tinycld-drafts`. On iOS the folder is in `Library/Application Support`, and on Android in `files`.

- **Date:** 2026-12-23. An iPhone 17 simulator with iOS 26.5, and an emulator with API 37. The debug binary of each, with `ferrobase dev`. Maestro and `adb shell input` typed the text.
- **The proof:** each text has a word that is in no other file. After a step, `grep -r` looks for the word in all data of the app: `xcrun simctl get_app_container <udid> org.tinycld.app data` on iOS, `adb shell run-as org.tinycld.app` on Android. `storage.log` is in it.

| Step | iOS | Android |
|---|---|---|
| Type in a record and in a reply, go to the home screen, stop the process | each text is in its own file with the last key, and not in `storage.log` | the same |
| The timers of the draft set to 10 minutes, so that only the event of the home screen writes | no file 6 s after the last key, and the full text in a file after the home screen | the same |
| Start the app again | the record has the row "You have text that is not saved.", and the reply has its text | the same |
| "Discard" | the file is gone, and the word is in no file | the same |
| "Continue", then a text that is too long for a copy, then stop and start the app | the row says "You have an older version of text that is not saved.", and "Continue" gives the older text back | the same |
| A save | the file is gone, and the word is in no file | the same |
| A record that opens for the edit and saves when it goes away, with an older version: show and hide it two times with no press | 0 saves, and the older version stays | the same |
| A record and a reply that the server refuses | the record has the row, the reply has its text, and both are in files. The reply is there after a stop and a start | the same |
| Sign out with three drafts, one of them typed some seconds before | the folder is empty, and none of nine words is in a file | the same, with eight words |
| The time of a write with ten other drafts of 190,000 characters each | 28 to 31 ms. With one short text, 7 ms | no number: the output of the run was not kept |

**Android can stop the app before it says that the app goes to the back.** One time, `am force-stop` came directly after the home key, and the log of the system had no `wm_on_paused_called` before the stop. The text since the last write was then lost. The timers make that at most 5 s of typing.

**The order of the files changed after the run on iOS of 2026-12-23.** Before, each write made a new file and then deleted the old one. Now a draft keeps its file, and a removal deletes the file before the entry of the index. The run on Android has the new order. On iOS, the steps that the change touches ran again on 2026-12-24, at `254e8a1f`, on the same simulator:

| Step, with the new order | iOS |
|---|---|
| Write a draft, type more, stop the process and start the app | the second write is in the same file. "Continue" gives both words back |
| "Discard" | the file is gone, and none of the two words is in a file |
| A save, then stop and start the app | the file is gone, the word is in no file, and the record shows the saved text with no row |
| Sign out with three drafts, one of them in an open edit | the three files and the file of the user are gone, and none of six words is in a file, also after a new start. The file with the id of a user of another server stays |

The other rows of the first table did not run again on iOS.

**A stop of the app during a write** can leave a temporary file with the text. On Android it is in the folder of the drafts, and the next start deletes it. On iOS it is not: from the source of Foundation (`Data+Writing.swift` of `swift-foundation`), an app in the sandbox writes it to a directory that the system gives (`itemReplacementDirectory`). The Foundation of iOS 26.5 can differ from this source. The start of the app does not look there. Nobody saw such a file; a write needs some milliseconds.

The files are not encrypted by the app, and the test does not look at the free space of the disk.

**For the code of the editor on Android:**

- Android does not open the keyboard for a page in which the user did not press before. The first press is on the read view, so a hidden text input takes the focus first and opens the keyboard.
- A text input that goes away with the focus closes the keyboard. The same hidden input takes the focus from the input of a dialog before that.
- A move of a web view ends with a layout, which can come after the page got the focus on a slow device. Android then takes the focus away. So the page gets the focus again after the first layout at its place. Before this correction, the page lost the focus in 5 of 64 edits, and after it in 0 of 130.
- A `blur()` in the page while the keyboard writes a word cuts the page off from the keyboard. The page does it only after the web view lost the focus.

**Corrected: a new edit could show no keyboard on Android.** In 1 of these 130 edits, at a machine load of 185, the keyboard did not open and four of five keys were lost. The next edit was good. On 2026-12-24, a trial page on the emulator forced the order of the events, with the code before the correction. "Opened" is 4 s or more after the press.

| Forced order, old code | The keyboard opened |
|---|---|
| None: the first edit after a start of the app | 2 of 2. In one of them the keyboard closed again by itself, near the keys |
| None: 5 edits one after the other | 5 of 5. In the first one it came 2.9 s after the focus |
| `Keyboard.isVisible()` held at true with the keyboard closed, first edit after a start | **0 of 3**. The first key then opened it |
| The same, in a page that already got keys | 3 of 3 |
| The keyboard of another input closes at the press, first edit after a start | 5 of 5. The event of the close came before the focus each time. A later event was not forced, so it is not ruled out |
| Another input goes away before the press | 1 of 1, and 2 of 2 after keys |
| Keys before the press, with no focus in the app | 2 of 2 |
| The JS thread is busy for 6 s at the press, and the keys come after that | 3 of 3 |
| The same, and the keys come in these 6 s | 3 of 3, but all five keys were lost each time |

- **Proved: an old value of `Keyboard.isVisible()` keeps the keyboard closed** in the first edit after a start, because `pageViewOf` (`page-view.ts`) then did not use the hidden input. In a page that already got keys, it did no harm. An edit after a press only, with no key, was not tried alone. Nobody saw such an old value without the hold.
- **The four lost keys: a well supported cause.** The log of that edit shows that the keys came too early. The press was at 10:43:07.5, the page got its text at 09.2 and again at 09.7, the script typed at 11.1, and Android connected the keyboard to the page only at 11.8. One key arrived.
- **The closed keyboard in that edit: not proved.** The log has no request to show the keyboard, and the keyboard never got a normal text input. This agrees with a hidden input that was not used.

The correction: an edit always uses the hidden input until its page had the focus for the first time. When React Native thinks that this input already has the focus, it ignores `focus()`, so the input first gives the focus away. Each later focus of the same edit keeps the old rule: the user can be typing then, and the hidden input would cut the word off. On iOS there is no hidden input, so nothing changes. The runs below, on the emulator, are of `bcda503e`. There, a second press in an open edit still counted as a new edit. The rule of "until the first focus" came after it, and has only unit tests:

| Order, new code | The keyboard opened, and all five keys arrived |
|---|---|
| `Keyboard.isVisible()` held at true, first edit after a start | 3 of 3 |
| React Native thinks that the hidden input has the focus | 2 of 2. The log shows that the input really got the focus. With the old code it did not, but the keyboard opened too, in a page that already got keys |
| Both together, in a page that already got keys | 3 of 3 |
| None: the first edit after a start | 3 of 3 |
| None: 10 edits one after the other | 10 of 10 |

**Owed on Android after this correction:** a first layout that comes after the focus was given and before the page says that it has it. The hidden input now gives the focus away and takes it again in that case. A kept draft and a press in an open edit ran later: see "The third turn on Android".

**Open defect: keys that come while the page has no focus are lost, or go into another input.** The most usual case is a press on another text while an edit is open: the keyboard is open then, so a user of a phone can lose keys too. There are two such times:

- **From the press to the focus of the page.** On Android, 0.18 to 0.47 s in the 10 plain edits, and 0.8 to 2.1 s in the first edit after a start. This time begins with the `touch` event in JS, so the time before JS gets the press is not in it. On a slow machine it is longer. It was not measured on iOS. In 9 of the 10 plain edits, and in the six first edits, the keyboard came after the focus of the page and the page kept its focus, so a user who waits for the keyboard loses nothing. In the last plain edit the page lost the focus again, through the hidden input, 0.06 s after the keyboard came. It got it back 0.16 s later, 0.71 s after the press.
- **While an open editor moves to another place.** The web view moves when its `PortalHost` mounts at another place: another surface takes the editor, or the screen draws the surface in another parent. On iOS, the keys of about 200 ms are lost. On Android, 0.13 to 0.48 s for each move: with a key about each 0.15 s and three moves, 1 to 3 of 52 keys were lost in each of 3 runs, and 2 to 3 with the old code. The keyboard closes and opens again in that time. One time, two of the lost keys were in another text input of the screen. G22 in `FERROBASE-GAPS.md` has the cause, which inputs can get the keys, the case of a button with a hardware keyboard, and the rule until a correction: the window of a native editor has no other text input.

In that last plain edit, the page got its focus a second time 2 ms after it said that it had the first one. From the code, the web view got the size of its place in the 0.3 s between the two, and Android can take the focus away at that layout. The message of the page does not tell if its focus came before the layout or after it, so the second focus stays. The new rule does not change it: the keyboard was not open yet, so the hidden input still takes part.

**A correction for the keys that go into another input.** The key is still lost. `EditorFocusInput` (`EditorPages.native.tsx`) is the hidden input of Android, now before all other inputs of the app. When the web view leaves its place after a touch, Android looks for the first view that can take the focus, and finds this input. `FocusPark` of the kit came later and is before it. After a key of a hardware keyboard, Android finds that one, and the keys go away there. The moves did not run again with it.

- **When it can take the focus** (`focus-input.ts`, `page-focus.ts`). From the request for the focus until the page says that it lost it. During a move and after a press on another text, it stays until the page says that it has the focus at its new place. Only events end this time, and no timer: the end of the edit, the loss of the page, the app in the background, or a press on another input while the hidden input has the focus. An open edit with no focus is not in this time: a page pushed over the edit, a dialog over it, or a reply box that waits. The first code had a limit of 0.5 s in place of the events, and that was too short for a slow phone. The form with events ran on the emulator in the second table.
- **`editable` does it.** An input that is not `editable` is not enabled, and Android gives it no focus. When it has the focus at the change, Android takes the focus away and closes the keyboard. `focusable` has no effect on an input of React Native on Android.
- **The page gets the focus only when the input is enabled on the device.** React Native runs a command such as `focus()` before the changes of the same frame. So the app waits for the second frame after the change.
- **It keeps its text for the page** since 2026-12-31 (see "The live documents run of 2026-12-31"), Enter does not take the focus away, and a screen reader must not see it.
- **An editor that waits outside the screen is not drawn** (`display: none`, `BootedEditor.tsx`), from the time that its page is ready. Its web view could take the focus: on 2026-12-24, "New group" in the settings was saved after an edit, the web view got the focus, and the keyboard stayed open. The code before this correction did it too.

The runs on the emulator, 2026-12-24, at a machine load of 80 to 145. "Old" is `e9358969`, "new" is `97158a5a` or its code during the work. The first dialog rows ran before the waiting editor was hidden:

| Test | Old | New |
|---|---|---|
| Three moves with keys, a field above the editor: runs in which the field got the focus | 3 of 3. In 2 of them it also got keys | 0 of 5 |
| The same, with the field in the `ScrollView` | not run | 0 of 3 |
| The same, with a button first, and Space and Enter: runs in which the button was pressed | not run | 0 of 1. A second run was stopped, and showed no press until then |
| Settings, "New group", by touch, after an edit in the same start: the keyboard is closed after "Save" | 0 of 2 | 4 of 4, and 1 of 1 before an edit |
| A dialog with a field closes: before any editor, after an edit, with an editor that waits, on a page pushed over an edit, with an open reply box, and the link dialog cancelled. The keyboard is closed, and the hidden input does not have the focus | not run | yes, 1 time each. The page over an edit 2 times. **This does not prove the correction:** the dialog of the kit takes the focus from its field when it closes, and that alone can give this result |
| "Apply" of the link dialog: the next keys go into the text | not run | 1 of 1 |
| Save, cancel, the system back, and another page over an edit: the keyboard is closed | not run | yes, 1 time each |
| The first edit after a start: the keyboard opens, and all five keys arrive | see above | 3 of 3 |
| Plain edits, one after the other | see above | 5 of 5 |
| A start of the app with hardware keys: the hidden input does not get the focus | not run | not valid: the keys came before the app had a window |

The second turn, on the same emulator and the same day. "Old" is `e9358969`, "new" is `13c813b1`, with events and no limit:

| Test | Old | New |
|---|---|---|
| A press on another text while keys come: runs in which the field above the editor got keys | 2 of 2 | 0 of 3. With the limit of 0.5 s: 0 of 2, so this test does not show the difference between the limit and the events |
| "New group" with an open reply box with no focus, then Save by touch: the keyboard is closed | 0 of 1 | 0 of 3 ("Not corrected") |
| "New group" with an editor that waits and whose page is not ready: the keyboard is closed | 1 of 1 | not run |
| A dialog with a field, on a page pushed over an edit, then Save: the keyboard is closed | 1 of 1 | 1 of 1 |
| The same, on a page with an open reply box | 1 of 1 | 1 of 1 |
| The link dialog over an edit, then Cancel: the keyboard is closed | 1 of 1 | not run |
| TalkBack, from "Link" in an open edit, 5 swipes to the right | the frame stays at "Link", 1 of 1 | the frame stays at "Link", 1 of 1. A walk from the first element stopped there too |
| Tab with no edit open, 8 times: the hidden input does not get the focus | not run | 1 of 1 |
| Tab in an open edit | the first Tab gives the focus to the hidden input, the second one to a button of the page, and the third one to a field, 1 run in the third turn | the first Tab gives the focus to the hidden input, and the second one to a field of the page, 1 run |
| The accessibility list of the screen, with an open edit | not run | the hidden input is not in it, 1 run |
| An editor in a native `Modal`, three moves with keys | not run | the field of the modal got keys, and 3 of 52 were lost, 1 run |

**Closed: TalkBack stopped at "Link" in an open edit** (lane 1e, Task 4j). The stop came from our test, and not from the app. The test made a text dump (`uiautomator dump`) before TalkBack was on for the first time in that start of the app. After that, the frame stops at each web view, also on a page with only a text (2 of 2). With no dump before, the frame goes from "Link" to the web view, the text, "Save" and the rest of the page. "The third turn on Android" has the runs.

**Known limit: the first Tab in an open edit is lost.** It goes to the hidden input, and the next Tab goes to a text field of the screen (one run, with the new code). The old code loses it too (one run), so this is not new. The reason comes from the source of Android 36 and was not traced:

- In touch mode, a Tab looks only at the inputs and the web view. After the last one it starts again at the first one, and that is the hidden input.
- The test for a Tab (`View.java:15065`) and the test for the focus that the app gives (`View.java:15398`) are the same, `canTakeFocus()`. React Native has no property for a text input that changes only the first one.
- A new input in place of the hidden one usually does not help. React Native takes the focus off an input before it removes it (`TextInput.js:304`), and in touch mode Android then gives the focus to no view (`View.java:8573`). When no other input is there, each Tab could then come back to the page, and that is worse than one lost Tab.
- From lane 1a, read, not run: with an open edit the first **two** Tabs are lost. The hidden input gets the focus for a moment, and is then set not editable.

**Corrected after this turn:** when an input of a dialog had the focus, the app now opens the keyboard again after "Apply". It ran in the third turn.

In the two runs of the first table with a correct count, 2 and 3 of 52 keys were lost. The page got the focus back 0.12 to 0.87 s after a move. After the press of a plain edit it was 0.28 to 0.54 s, and 0.75 to 1.9 s in the first edit.

**Known limit: a hardware keyboard can press a button after an input goes away.** It is not a fault of the editor. When Android is not in touch mode, it gives the focus to another view, and that can be a button.

- **A plain input in a dialog: seen, 2 of 2.** The steps: open the dialog, type, press an arrow key, press Enter. The dialog closed, `mInTouchMode` was false, and the first button of the screen had the focus. Space and Enter then pressed it two times.
- **The editor: not seen in 4 runs, and they prove nothing.** After an arrow key and Escape the edit ended, but Android was still in touch mode, so no button could get the focus.

Not corrected:

- **A native `Modal`** is another window with its own focus. An editor in it has no hidden input.
- **"New group" with an open reply box on the same screen.** After Save the web view of the reply box has the focus, and the keyboard stays open: 1 of 1 with the old code, 3 of 3 with the new code. The fault is in the kit. It calls the blur of the field (`ui/overlay/hold-native-focus.ts`), but the field is gone when Android runs it: `Unable to find viewState for tag 1110 for commandId blur`. The form goes away in the same change as the save. A `PromptDialog` stays for 300 ms, and its keyboard closed.
- **"New group" and an editor that waits, whose page is not ready yet.** It is still drawn, so its web view could take the focus. One run with the old code closed the keyboard. The new code did not run.
- **The app gave the page the focus, and the user presses another input before the page has it.** The page answers each focus that the app gives it, also when nothing changed. But when it does not get the focus, it can only answer that it does not have it, and the app cannot tell this from an answer that comes too early. React Native tells the app nothing about the focus of an input of another part. So the hidden input can take the focus until the edit ends, the page is lost, or the app goes to the background. If that other input goes away in this time, the keyboard stays open.

Owed on a device, before the block in "Open items" of `CONVERSION.md` ends: "New group" with an open reply box after a correction of the kit, the keys from the press to the editor with the new code, the arrow keys at the end of the text, a page pushed after a move for which the page sent no message in the old code, and iOS. A screen with no editor ran with an input that goes away or loses the focus. The input was gone before the first look, so only the good end was seen.

### The third turn on Android

On 2026-12-24, 07:54 to 08:23, on the emulator `tinycld_task13` with WebView 145.0.7632.218 and TalkBack 17.0.0. The code was `37af8b4a9`. The arrow keys ran also with `59e3f23f4`.

| What ran | Result |
|---|---|
| TalkBack in an open edit, no text dump before, swipes to the right | "Link", the web view, the text, "Save" and the rest of the page: 2 of 2 with the keyboard open, 1 of 1 with it closed. Back to the left: 1 of 1. The frame was never on the hidden input |
| "Apply" of the link dialog, then a letter | the keyboard is open and the letter is in the text: 1 of 1 with a touch, 1 of 1 with Enter. The keyboard was the small bar for a stylus. The old code did not run |
| A press in an open edit while keys come | 2 of 2 good, no key lost |
| Three moves with keys | 1 of 1: no key in another input, 1 of 52 lost |
| The link dialog over an open edit, then "Cancel" | 1 of 1: the keyboard stays closed, and no input has the focus |
| ArrowUp or ArrowLeft at the start of the text, no other field on the screen, `37af8b4a9` | the editor lost the focus and the next letter was lost: 3 of 5 |
| The same with a field above the text, `37af8b4a9` | no fault, 2 of 2 |
| ArrowUp or ArrowLeft at the start of the text, `59e3f23f4` | no fault, 4 of 4 |
| **The first edit after a start of the app, with a kept draft and a field "Above" before the text, while keys come** | **bad, 1 of 1: "Above" got the first 4 letters, and the text got the other 48** |

Not run: "New group" with the corrected kit, and iOS.

**Open defect until it runs on a device: keys between the press and the editor went into another field.** The cause, from the log and the source of Android 36:

1. The app gave the focus to the hidden input only when the page had its editor. That was 1.6 s after the press in this run.
2. Before that, no view had the focus. At the first letter key, Android leaves touch mode and gives the focus to the first view in the tree that can take it (`ViewRootImpl.java:7311` and `:7328`, `View.java:15338`, `ViewGroup.java:3385`). That was the field "Above", and it got the key.

**The fourth turn, the same day, 08:46 to 09:14.** Each run had a new start of the app, then the press and 20 letters with a hardware keyboard:

| Code | Case | Result |
|---|---|---|
| `59e3f23f4` | a field above the text | bad, 5 of 5: the field got 5 to 7 letters |
| `59e3f23f4` | the same, and JS is busy for 3 s from before the press | bad, 3 of 3: the field got 19 or 20 letters |
| `59e3f23f4` | a field below the text | good, 2 of 2 |
| `726153555` | Tab, no edit open | bad, 2 of 2: Tab stops on the guard, which the user does not see |
| a trial form near the last one | a field above, and the same with JS busy | no letter in the field, 1 of 1 each. These runs do not count: an old script was still there, and the code changed after them |
| the same trial form | 8 times Tab, no edit open | no stop on the guard, 1 of 1 |

TalkBack did not start in time in this turn, so it has no result.

**The fifth turn, the same day, 10:10 to 10:24.** The code was `5a03ccb4c`, with a load of 15 to 62. It had a guard of its own, `FocusGuard`, and not yet `FocusPark` of the kit. So its results for the first keys and for Tab are not results of the code of now. The runs had a new start of the app as before:

| Case | Result |
|---|---|
| TalkBack, no edit open, swipes to the left and to the right | good, 9 of 9 steps: no stop on the guard. One stop is the edit button of the text |
| a field above the text | good, 5 of 5: no letter in the field |
| the same, and JS is busy for 3 s | good, 3 of 3 |
| the field has the focus before the press | 2 letters went into the field, 3 of 3: the first known limit below |
| another page over this one, and back | good, 1 of 1: no guard, and then one again |
| Tab, 10 times | no stop on the guard |
| Shift+Tab, 12 times from the first field | the focus stays on the first field: the guard sends it back |
| JS is busy, a press on the text, and then a press on the field above | **bad, 2 of 2: the text took the focus, and the letters for the field went into the text** |
| ArrowRight and ArrowDown at the end of the text | no result: the caret was not at the end |

The cause of the bad case: JS hears of a focus only by an event (`_onFocus`, `TextInput.js:427`), in the order of what the user did. So at the press it did not know of the field, and some frames later, when the hidden input was enabled, it did. The app then took each input for one of before the press. Now the app compares it with the input at the press, and a new one ends the press. A request that waits for the place of the page does the same. The sixth turn ran it.

**The sixth turn, the same day, 16:41 to 17:01.** The code was `566342fe4`, with `FocusPark` of the kit and without the guard, at a load of 30 to 195:

| Case | Result |
|---|---|
| a press on the field above while the text opens, with JS busy, and then a press in the open text | good, 3 of 3: the letters stay in the field, and the page takes no focus. The later press opens the keyboard, and its letter goes into the text |
| a field above the text | good, 5 of 5: no letter in the field. The first letters are lost |
| the same, and JS is busy for 3 s | no letter in the field, 1 of 1. All 20 letters are lost |
| a touch on an empty place, and Tab for two rounds, with no edit and with an open one | good, 1 of 1 each: `FocusPark` has the focus one time in each round |
| Tab and Shift+Tab over the whole page | good, two rounds each |
| "Start edit" in a menu | the keyboard opens and the next letter goes into the text, 1 of 1. The menu was a sheet at this width, and the window of the app kept the focus. So this does not test the second focus after a menu |
| an open edit with the keyboard closed by the user, and the notification shade down and up | good, 1 of 1: the keyboard stays closed |
| TalkBack | each of 9 frames was on a view of the screen, but on the settings: the page with the text did not open. No result for that page |
| **Seen and not expected** | the soft keyboard is closed after the case with JS busy (below). With an open edit and after the touch, the first Tab gives no view the focus |
| Not run | a field with the focus before the press, a hardware key before the press, a menu over an open edit, the arrows, and the steps 21a, 23 and 25 of the kit over a page with an editor |

**The closed keyboard after a busy time.** The pictures, about 3 s after the last letter:

| Code | JS busy, the letters come in that time | JS not busy, letters also after the focus of the page |
|---|---|---|
| `59e3f23f4`, turn 4. Its editor host is the one of `v1` at `0cf18f2e0`, except for one test | closed 1 of 3 | open 7 of 7 |
| `5a03ccb4c`, turn 5 | closed 3 of 3 | open 5 of 5 |
| `566342fe4`, turn 6 | closed 1 of 1 | open 5 of 5 |

**The probable cause**, from the source: a letter of a hardware keyboard ends the touch mode of Android (`ViewRootImpl.java:9207`), and React Native opens the keyboard for `focus()` only in touch mode (`ReactEditText.kt:427`). So the hidden input takes the focus and asks for no keyboard. This is a rule of React Native, and `page-view.ts`, which asks, is the same file in `v1`. It fits all eight runs of the seventh turn (the next table): four with no letter and four with letters, half of them on `v1`. It is not proved: a letter that comes while the keyboard is open does not end the touch mode, see "Not proved" below.

**The seventh turn, the same day, 17:32 to 17:54.** Our code was `566342fe4`, and `v1` was `5e6358702`, which has `FocusPark`. Both had the same trial page, one after the other, at a load of 25 to 72. "Requests" are the entries of the app in the history of `dumpsys input_method` from the start of the run:

| Case | Our code | `v1` |
|---|---|---|
| JS busy for 3 s, a press on the text, and no letter | keyboard open 2 of 2, touch mode true, a request each time | the same, 2 of 2 |
| the same, and 20 letters in that time | keyboard closed 2 of 2, touch mode false, no request | the same, 2 of 2 |

So a user who presses and waits gets the keyboard. One who types with a hardware keyboard in the busy time does not, with our code and with `v1`.

The other steps, with our code only:

| Case | Result |
|---|---|
| the keyboard is open, and then one letter from `adb` | 1 run: the letter is in the text, the keyboard stays open, and the touch mode stays true |
| TalkBack on the page with a text, no edit open | 12 looks, in 11 of them a frame on a view that the user sees. In the other one, the picture shows the frame on the message of the trial |
| "Start edit" in a menu that is a window of its own | keyboard open 2 of 2. The window was back 0.1 to 0.2 s before the page got the focus, so the second focus had nothing to do and is not tested |
| a hardware key first, and then a press on the text | good, 1 of 1: `FocusPark` takes the key, the keyboard opens, and the next letter is in the text |
| the field has the focus before the press | 2 letters went into the field, 1 of 1: the known limit |
| ArrowRight and ArrowDown at the end of the text, with a field below | good, 1 of 1 each: the next letter is in the text |
| steps 21a, 23 and 25 of the kit over a page with an editor, with `PromptDialog` | nothing is pressed and no letter in the field of the page, 1 of 1 each. Step 23 ran without Space and Enter |
| **Seen and not expected** | a menu that is a sheet closes over an open edit, by a press on its item: no view has the focus, the keyboard is closed, and the next letter is lost. The edit stays open, 1 of 1. `v1` did not run it. The probable cause is below |
| the same, closed with the back button | no result: the menu was still open |
| **Seen and not expected** | after step 25 a key opens the soft keyboard with no field. The kit has this fault, see "The two faults with a key stay as they are" |

**Not proved:** why the touch mode stays true after a letter in an open edit, and why the keyboard opened 3 of 3 in the older table with keys in a busy time ("a new edit could show no keyboard"). A possible reason for both, from the source: Android gives a key to the keyboard app first, and looks at the touch mode only after that (`ViewRootImpl.java:1781`). A key that the keyboard app takes for an input then does not end the touch mode. `FocusPark` is no input.

**The lost focus after a sheet menu over an open edit.** The log shows no change of the window focus and no new focus of the page. The rest is read, not run:

- The sheet is a view in the window of the app. Its `LayerFocusHolder` takes the focus of Android from the web view, and `useBlurOnClose` takes it from the holder at the close. On native, the kit gives the focus back to nothing (`useLayerFocus`).
- The page tells the app that it lost the focus, and the editor does not ask for it again. The second focus after a menu is only for a menu that is a window.
- The files of the kit and of the toolbar are the same on `v1`, and its editor does not ask again either. The eighth turn shows the fault on `v1`.
- The "More" menu of `RichTextToolbar` is such a menu. Only the commands for a link and an image asked for the focus after it.

**Corrected for the focus, and not for the selection:** each command of the toolbar now asks for the focus when the page of an open edit does not have it (`focusAfterCommand` in `page-focus.ts`).

**The eighth turn, 2026-12-24, 18:25 to 18:42**, on `tinycld_task13`. Our code was `5dddd32d5`, and `v1` was `5e6358702`. The trial page has the toolbar in a narrow box, so that each button is in the "More" menu. At the full width of a phone all buttons of this toolbar fit, and there is no such menu. One run each:

| Case | Our code | `v1` |
|---|---|---|
| **More**, **Bold**, the letter M, with the caret at the end | good: the keyboard is open, the web view has the focus, and a bold M is at the end | **bad:** no view has the focus, the keyboard is closed, and the M is lost |
| the same with the word "Note" selected | **bad: the selection is gone.** "Note" is not bold, and a bold M comes after it. The focus and the keyboard are good | **bad:** "Note" is not bold, no focus, no keyboard, and the M is lost |
| the same with the caret, and the menu in a window of its own (display density 200) | good: a bold M at the end, and the keyboard is open. The log shows no new focus of the page, so this does not prove `giveAgain` | not run |
| **More**, **Bold**, and then a touch on the field above | good: the field keeps the focus and gets the M | not run |
| the same, and JS is busy for 3 s after Bold | the same. In the run before this one, the page had the focus before the touch. In this one, both messages came together after the busy time, and their order on the device is not known. So the test in `giveNow` for another input is shown only by unit tests | not run |
| **Link**, **Cancel**, and then **Bold** in the toolbar | good: the keyboard is closed after Cancel and open after Bold, and a bold M is at the end | not run |
| an open edit, a touch on the field above, a letter there, and then **Bold** in the toolbar | good: the next letter is a bold M in the text | not run |
| the trial menu closed with the back button (it was still open after one press, and closed after two) | the limit below: no focus, the keyboard is closed, and the M is lost. The edit stays open | not run |
| step 23 of the kit with `PromptDialog`, with Space and Enter two times each | good: Enter sends the dialog, no button of the page is pressed, and no letter is in the field | not run |
| **Seen and not expected** | the selection is gone after the menu. Android shows its bar "Cut, Copy, Paste" over a toolbar that is above the text, and it covers buttons | the same, both |

**A menu ends the selection of the text on Android. Corrected with unit tests only.** The cause, from the source of Chromium 145.0.7632.218: when the web view loses the focus of Android, it first puts the caret at the end of the selection (`dropFocus` in `SelectionPopupControllerImpl.java`, `CollapseSelection` in `web_frame_widget_impl.cc`), and then the page loses its focus (`onFocusChanged` in `ViewEventSinkImpl.java`). ProseMirror reads the new caret by `selectionchange`, because the text is still the active element of the page. A web view of React Native has no switch for this. Not proved: if ProseMirror reads the caret before or after the `blur` of the window, so the correction and its tests have both orders.

The page now keeps the selection of before (`kept-selection.ts`), and the next command of the app puts it back first, also after the dialog of a link. A touch, a key or another selection of the user ends it, and so do another text, another edit, and a focus with a place for the caret. A caret that comes just before the `blur` counts as the lost selection only where Chromium puts it: at the end of a selected text, or beside a selected image. A command does nothing in a read-only text. A change beside it moves it, and a change in it ends it. In a shared document, each change from another person ends it, because the editor then replaces the whole document. The toolbar shows the state of the caret while the menu is open, and not the one of the kept selection.

Owed on Android: **More**, **Bold** and a link with a selected word; the buttons in view with a selection; `giveAgain`, which has no device proof. Owed on iOS: a menu in a window of its own.

**The correction.** The sixth and the seventh turn ran the form with `FocusPark`. The second focus after a menu has only unit tests.

- The hidden input is the first input in the tree. It is wanted from the press itself and until the page has the focus or the edit ends.
- A hardware key can come before JS knows of the press. Then `FocusPark` of the kit (`ui/overlay/focus-holder.tsx`) takes the focus, and the key is lost. It is the first view in the tree that can take the focus after a key (`ViewRootImpl.java:7311`, `View.java:15338`).
- The guard of the fifth turn is gone. It gave the focus away, and Android would give it to `FocusPark`. The next Tab would come to the guard again, so Tab would never get to the page (`FocusFinder.java:385`). With no guard, Shift+Tab goes from the first view to `FocusPark` and then round to the last view.
- "Edit" or "Reply" in a menu: a menu is a window of its own, and the window of the app gets the focus 0.2 to 0.6 s after the press. Android opens no keyboard for an input of the app before that (`InputMethodManager.java:2451`). So a focus that was given before that is given a second time when the window of the app has the focus (`blur` and `focus` of `AppState`). The app does not wait with the first one, because an editor in a popover is in the other window itself.
- When a page does not answer in 3 s after it is loaded (20 s while it reads a Markdown, because a long one takes a phone more than 3 s), or the editor does not load, the hidden input goes away and the user gets a message. The start of the page has a limit of 10 s. When the process of the page stops during the wait, the app waits for the new page, and only a second stop gives the message. A press that ended in the background gives no message.
- A page that comes late does not take the focus from an input that the user went to during the wait, and that user gets no message. A kept text that comes after the page had the focus does not take it back either.
- iOS has no hidden input. There, a press on a text takes the focus from another input only when its page is not ready. Its keys are then lost and do not go into that input, and the keyboard closes and opens again. When the page is ready, the keyboard stays, and keys can go into the other input until the page has the focus. Owed on iOS.
- iOS tells nobody that the user went to another input. So the app compares the input with the focus after the press with the one when the page comes. A user who presses again on the input that kept the focus is not seen, and the page takes the focus.

**Known limits:**

- A field that already has the focus keeps the keys until JS handles the press. It is where the user typed before. Android can also have given the focus to that field, for example after Enter opened the page. Enter in that moment can submit the field.
- When the user goes to another input in the moment in which the app gives the focus to the hidden input or the page, JS does not know of it yet, and the text takes the focus.
- A native `Modal` is another window. It has no hidden input of its own, so the first key can go into a field of that window.
- On native, a menu that closes with no command of the editor (a press outside, or an own menu item) does not give the focus back to the text. The user touches the text again. With a hardware keyboard, the next letters are lost. An own item and the back button ran one time each on Android, and the press outside is read. A screen that wants the focus back uses `onRestoreFocus`. `Dialog`, `Sheet` and `Drawer` have it, and `Menu` and `Popover` do not.
- A title has the focus, the user presses **Bold**, and at once touches the same title again: the text takes the focus. The app compares the input with the one at the command, and it is the same one. Read, not run.
- Two web editors on one page, as `text` and `calc` can have: when the user goes from the first one to the second one just after a command, the first one takes the focus back. The app sees only text inputs, and not the focus of another page. Read, not run.
- `insert-image` always asks for the focus, also when an upload ends while the user types in another field. No screen on native calls it now. Before the first one does, the app must remember the input that had the focus at the start of the upload.
- When the user closed the keyboard on purpose, **More** and **Bold** open it. Read, not run.

**The arrow keys.** On Android, a web view gives an arrow key that its page does not use to the next view on that side. So the page now stops each arrow key with no modifier that has no place to go: at the start, at the end, at a selected image or line there, and on the other side in a text from right to left. A script pressed each arrow key at each place of small documents in Chromium on a Mac: 107 of 1608 presses had no use and were not stopped before the change, and 0 of 1756 after it. In a text from right to left, 4 presses beside a line or in a table are stopped although Chromium would move the caret. The end of the text and right to left did not run on a device.

No screen of core uses `LazyEditor` now. Since 2026-12-31, the hidden input gives the keys that come before the first focus to the page: see "The live documents run of 2026-12-31".

**Open defect: a start of the app can come up signed out.** It was seen one time on Android, at a very high load. No log of that start is there, so nobody knows which of these ways it was. Each one was forced on 2026-12-24:

| Way | Result | State |
|---|---|---|
| The key store answers a read later than the 10 s of Ferrobase, or fails one time | The sign-in form showed for about 1 s or more, and then the app opened | corrected: the form shows only after two failures one after the other. A unit test; not run on a device |
| The app stops after the server renewed the session, and before it saved the new token | With the next request 10 s after the lost one, the user stays signed in. After 31 s: **signed out for good.** Both in a test with a real server. Also seen on the emulator, with a proxy that held the answer and 2 min 13 s before the next request: the server answered 401, and its session has the end reason `reuse` | corrected by Ferrobase `5ce0e86d`: the server gives the user a new token also after its grace time, for 7 days after the renewal (`auth.refreshPreviousMaxSeconds`). A later start is signed out. A test with a real server; not run on a device |
| The same, two times, and a third start 20 s after the first renewal | Signed out for good, in a test with a real server | corrected by Ferrobase `5ce0e86d`, by its text; this case did not run again |
| The server renews the session, and the answer never comes | The user can be signed out for good: it depends on the time of the network. In a test with a real server, the second request came after 30 s and got 401 | corrected by Ferrobase `5ce0e86d`: the client stops a renewal after 25 s and sends it one more time, then it waits 4 s or more. The user stays signed in after one and after two lost answers, in tests of native with a real server; not run on a device. No test has the cookie of the web: that it is the same there comes from the source. **After a failed renewal the client sends no other one for 5, 15, 45 and then 60 s (G176).** So an app that starts can say for about 75 s that the server does not answer, although the network is back. That time is calculated. **After many lost answers one after the other the server still ends the session**: by the text of Ferrobase, after the 5th to 9th use of one token on native, and the 5th to 25th on web |
| The server answers 500, 503, 429, 502 with HTML, or 401 with another code | The session stays, and the app shows that the server does not answer | no defect |

G114 in `FERROBASE-GAPS.md` has the reason. Core sent a second renewal of its own after 15 s until that pin. It is gone: beside the new client it used one more of the few permitted uses of a token for each slow answer. The tests are in `packages/core/client/lib/session-renewal.test.ts`. The forced starts did not run on iOS or on the web.

## Safe area

`node_modules` has one copy of `react-native-safe-area-context`, and One has its own copy inside. One removes the native code of the npm copy from the binary. In your code, import from `one`.

These packages import the npm name: `@react-navigation/elements`, `@react-navigation/native-stack`, `@react-navigation/bottom-tabs`, `react-native-screens/reanimated` and the toast of `@gluestack-ui/core`. Since `9ac16922` (G42), the native build and the web build give them the copy of One.

- **`<Stack>` of One needs no other code.** The interim that this section had, a second provider for the insets, is not necessary. The app never used it.
- **Do not add `react-native-safe-area-context` to `dependencies` or `devDependencies`.** The build then takes the npm copy again, and One links its native code.
- `useSafeAreaInsets` of `one` gives the insets below a `Stack`.
- Not run: `Tabs`, the toast.

## Screen reader and overlays

**Not done with a screen reader.** The unit test `front-layer.test.ts` proves which views get `aria-hidden`. It does not prove what TalkBack and VoiceOver do with it. Do each step on Android with TalkBack and on iOS with VoiceOver, in the layout of a phone. Swipe right from the first element to the last one, and write down each element.

"List" in the columns: the step passed in the list of the accessibility elements, and not with VoiceOver or TalkBack. See "The run on iOS of 2026-12-24" and "The run on Android of 2026-12-24". On Android, use `uiautomator dump --compressed`. Without `--compressed`, the dump also shows the views that are hidden from a screen reader.

| Step | The screen reader must reach | iOS | Android |
|---|---|---|---|
| No overlay, in the labels of the settings | the page and the tab bar | list | list |
| "More" in the tab bar (a sheet) | only the sheet, and not the tab bar below it | list | list |
| "New label" (a sheet with a field). The field has the focus | only the sheet | list | list, with "Change password" |
| A member of a group, then its remove button (a sheet above a drawer) | only the sheet | list | list, with a drawer of a temporary page |
| Cancel in that sheet | only the drawer | list | list, with the same drawer |
| Close the drawer | the page and the tab bar again | list | list |
| A menu that opens from a dialog or a drawer | only the menu | list | list |
| A dialog, with the server stopped, so that the notice of the connection shows | the dialog and the notice | list. The eye does not see the notice: the drawer covers it | list, and the eye sees the notice |
| A save in a dialog that fails with a message | the dialog and the message, with its button to close it | list, with a message of a temporary page. The press on its button closes the dialog: failed | list, with a message of a temporary page. Its button closes only the message |
| The sidebar of a package, open | only the sidebar | list | list |
| A tablet: a dialog in the center, then a drawer | only the dialog, only the drawer. Not the rail | list, on the iPhone in landscape. With a sheet of the frame, the rail stays in the list: failed | list, on the phone in landscape. Also with a sheet of the frame after a turn |
| A member of a group (a drawer). Then read the accessibility list of the screen (Android: `uiautomator dump --compressed`, iOS: the Accessibility Inspector) | the page below the drawer is not in the list | passed | passed |
| "Delete label" (a question). Then read the same list | the page below the question is not in the list | passed | passed |

Also look for two faults that a test cannot show:

- An editor in the page keeps its text and its caret when a dialog opens and closes above it.
- After an overlay closes, the focus of the screen reader is not lost at the top of the screen.

## Screen reader and a change of page

**Not run on a device.** The unit test `page-focus.native.test.ts` proves when the app asks for a move of the cursor. It does not prove that VoiceOver and TalkBack do it. The source of the navigator says:

- **iOS.** The settings, the help and the pages of a package are in a stack. A push and a pop of `UINavigationController` tell VoiceOver about the new screen, so the app does nothing there. Between two apps, and between an app and the settings, no stack moves: only the views change. There the app moves the cursor to the main heading.
- **Android.** `react-native-screens` hides the page below from TalkBack, and moves no cursor. So the app moves it to the main heading for each change of page, and one more time at the end of the animation of a stack.

Do each step with VoiceOver on iOS and TalkBack on Android, in the layout of a phone. Write down what the screen reader says, and where the cursor is.

| Step | The cursor must be on | iOS | Android |
|---|---|---|---|
| The start of the app, signed in | the place that the system chooses. The app does not move it | not run | not run |
| From an app, a press on another app in the tab bar | the main heading of the other app, one time | not run | not run |
| "More", then "Settings" | the heading "Settings", after the sheet is gone. Not "More" | not run | not run |
| "Profile" in the settings | iOS: the first element of the page, which can be the back control. Android: the heading "Profile". Android must say it one time: the app asks two times | not run | not run |
| Back, with the control and with the gesture | iOS: the place that the system chooses. Android: the heading "Settings" | not run | not run |
| A form in the list of the forms, on a slow network | the name of the form, when it comes | not run | not run |
| A page whose first field opens the keyboard | the field, and not the heading | not run | not run |
| Type in a field of a page, then press a link of that page with the keyboard open. On Android the page below stays, and its field can still count as the one with the focus | the main heading of the new page, and the keyboard closes. Write down if the cursor stays on the page below | not run | not run |
| "Agree" in the terms of an app | the main heading of the app, when it has one | not run | not run |
| A form in the list of the forms, on a slow network. Touch the page before the name comes | the place that the user touched. The name does not take the cursor | not run | not run |
| An administrator disables the member. The page of the member goes to the sign-in form | any place of the form. The screen reader says "Your session ended" | not run | not run |
| Sign out | any place of the form. The address stays, so the app does not move the cursor. Write down if it is lost | not run | not run |
| "Continue" in a step of the setup, and then a step from the list | the heading of the step that opens. Write down if iOS moves the cursor after that | not run | not run |
| "Use an authenticator app" in the sign-in of an organization that requires a second step | the heading "Set up an authenticator app" | not run | not run |
| A `ContentHeading` that mounts together with a field that has `autoFocus`. No screen of core has one, so change one for the trial | the field. The app reads which field has the focus before the native event comes, so the heading can take the cursor. Write down the order | not run | not run |
| "Delete" in the menu of a form in the list of the forms, then "Delete" in the question. The row with the menu goes away | the place that the system chooses. The app moves the cursor only on the web. Write down if it is lost, or at the top of the screen | not run | not run |
| Settings, Security, "New recovery codes", then confirm the dialog. Also on a tablet, where the dialog is not a sheet | "Save your recovery codes", and the cursor stays there | not run | not run |

A way back does not put the cursor on the row that the user pressed, as the web does.

## Order of overlays on a phone

A sheet that opened from a centered dialog was below it before the correction. The unit test `layer-order.test.ts` proves the host of each surface on native, not what the screen shows. For the columns, see "The run on iOS of 2026-12-24" and "The run on Android of 2026-12-24".

| Step | Correct result | iOS | Android |
|---|---|---|---|
| A centered dialog, then a menu with `auto` in it (a sheet) | the sheet is above the dialog, and its rows take a press | passed | passed |
| The same, with a field in the sheet and the soft keyboard open | the sheet is above the keyboard and clears the home indicator | passed | passed |
| The back button two times | the first one closes the sheet, the second one the dialog | no button | passed. With the keyboard open, one more press closes it first |
| A drawer, then a sheet that the page opens beside it | the sheet is above the drawer | passed | passed |
| A swipe on a drawer whose owner refuses the close, as in a save | the drawer comes back | passed, and its field keeps its text | passed, and its field keeps its text |

## Keyboard and overlays

Before the correction, the keyboard stayed open on the Android emulator after "New group", then "Cancel". An overlay now takes the focus from its own field when it starts to close. The unit test `blur-on-close.test.ts` proves which field gets the blur, not that the keyboard closes. Do each step with the soft keyboard open. For the columns, see "The run on iOS of 2026-12-24" and "The run on Android of 2026-12-24".

| Step | Correct result | iOS | Android |
|---|---|---|---|
| "New group" on a phone (a sheet), then Cancel | the keyboard closes with the sheet | passed | passed |
| The same, with a press on the backdrop | the keyboard closes with the sheet | passed | passed |
| The same, with a swipe down | the keyboard closes with the sheet | passed | passed |
| The same, with the back button two times. The first one closes only the keyboard | the sheet closes, and the keyboard does not come back | no button | passed |
| "New group", a name, then Save | the keyboard closes with the sheet | passed | passed since a closed layer keeps its content for one more task: 8 of 8 with an open reply box on the screen. Before that, two runs of two **failed** in one trial, and with an open reply box 0 of 4 passed ("The web view that moves"). Before the editor that waits was hidden, 0 of 2 after an edit in the rich text editor; after it, 5 of 5. "New label", then Save: passed |
| "New group" on a tablet (a dialog in the center), then Cancel | the keyboard closes with the dialog | failed on the iPhone in landscape: the keyboard covers Cancel and Save. With the X, the keyboard closes. No iPad ran | **failed** on the phone in landscape: the full-screen editor of the keyboard covers the dialog. After the back button, Cancel works. No tablet ran |
| A drawer with a field that has the focus, then its close button | the keyboard closes with the drawer | passed | passed |
| A drawer with a field that has the focus, closed by a swipe | the keyboard closes when the finger goes up, and not at the end of the slide | passed | the keyboard closes. The moment was not examined |
| A popover with a search field on a tablet, then a press outside | the keyboard closes with the popover | passed on the iPhone in landscape, but the popover turns the app to portrait | not done |
| "New group", then a link of a notification that opens another page | the sheet and the keyboard close | passed with a `tinycld://` link. No notification ran | passed with a `tinycld://` link. No notification ran |
| A drawer with a field, a question above it, then Cancel in the question | the drawer stays, and its field keeps its text | passed | passed, with the back button in place of Cancel |

### The corrections of 2026-12-24, on a device

**Done in part on iOS, not done on Android.** For the iOS column, see "The second run on iOS of 2026-12-24". Do each open step on iOS and on Android, but for the steps that name one. The phone is upright, unless a step says "on its side". On its side, a phone gets the layout of a tablet, and a dialog is in the center.

"Trial page" is the temporary page below. Put it in `app/a/(app)/overlay-trial.tsx`, use the bundle of `ferrobase dev`, sign in, and open `tinycld://a/overlay-trial`. Delete it after the run. For step 11, the organization must have 12 groups or more.

| Step | Correct result | iOS | Android |
|---|---|---|---|
| 1. **Settings**, **Profile**. Touch **Name**, then **Choose emoji**. Press keys of a hardware keyboard, then **Close** | the keyboard closes with the open. The name has no new letter, and the keyboard stays closed | passed. No field had the focus, so the script could not press keys | not done |
| 2. Trial page: touch "Page field", then **Sheet**. Type a letter | the keyboard stays open, and the letter is in "Sheet field". **Most important on Android:** a late blur would close the keyboard | passed | not done |
| 3. Trial page: touch "Page field", then **Sidebar** | the keyboard closes | passed | not done |
| 4. Trial page: touch "Edit", write `@` and `A` | the keyboard stays, and the next letter goes to the editor. No list shows: the trial page draws none. The list with "Ann" needs a page with `AnchoredOverlayController`, such as one of a package | passed. The list: not done | not done |
| 5. Trial page: touch "Edit", type a word, then touch **Sheet**. Type a letter, close the sheet, and type again | write down where each letter goes, and if the keyboard stays. The kit takes no focus from an editor, because the editor is a web view (`docs/overlays.md`) | the letter goes to "Sheet field". After the close, the keyboard is closed, and a letter goes nowhere. The text of the editor stays | not done |
| 6. The same with **Drawer**, which has no field. Type a letter while it is open | write down if the letter goes to the hidden editor. This is the known limit | the keyboard stays open above the drawer, and two letters went to the hidden editor | not done |
| 7. On its side, one time turned left and one time turned right: open the user menu of the rail. Then **Settings**, **Rules**, **New rule**, and touch the trigger | the app does not turn, the menu is beside its trigger, and a row takes the press | the user menu passed on both sides, with a press on **Settings**. The menu of the trigger passed on 2026-12-30 | not done |
| 8. On its side: **Settings**, **Labels**, **New label**, type a name. Stop the server and wait for the notice of the connection. Touch the notice, then close the options | the notice is above the dialog, the options open, and "New label" is still there with its name | passed. When the server was back, **Save** worked | not done |
| 9. Trial page: open **Dialog**, touch **Message** in it. Touch the text "Trial", then **Dismiss notification**. Do the same with **Drawer** and with **Sheet** | the message is above each surface. The first touch closes nothing, the second one only the message. **On Android,** the shadow of the drawer (elevation) must not cover the message | passed with all three | not done |
| 10. Trial page: touch **Message** on the page. While it shows, touch a button of the page below its text | the button takes the press | passed | not done |
| 11. On its side, trial page: **Groups**. The keyboard is open. Scroll, and touch **Add** in the last row | the search stays, the roles scroll away, two rows or more show above the keyboard, and one press on **Add** works | not done | not done |
| 12. On its side: **Settings**, **Groups**, **New group**, touch **Description**. Then **Save** with a name, and again with the keyboard closed first | **Cancel** and **Save** are above the keyboard, the title is below the status bar, and **Save** takes one press. With the keyboard closed, the dialog is in the middle | passed on both sides, but **Description** shows only after a scroll. **Save** with the keyboard closed: not done | not done |
| 13. On its side, trial page: **Dialog**, which is higher than the room. Touch "Dialog field 1", scroll, touch "Dialog field 12" | the title and **Cancel** stay on the screen with and without the keyboard, and only the fields scroll. Write down if field 12 comes above the keyboard by itself: the kit does not do it | the title, **Cancel** and **Save** stay above the keyboard, with a similar dialog of 10 fields. The last field: not done | not done |
| 14. On its side: press ⌘/ on a hardware keyboard, or open the search from a page with `HelpSearchButton`. Open the soft keyboard | the dialog stays at the top, and its list ends above the keyboard | passed with a dialog of a temporary page with `placement="top"`. The search of the help: not done | not done |
| 15. `ferrobase dev`: sign in and wait 11 minutes. **Settings**, **Security**, **Change password**. Type a new password two times, with the focus in the second field, then touch **Change password** | the question for the proof opens, its field has the focus, and the keys go there | passed, two times of two | not done |
| 16. On its side, with the camera at the left and then at the right, trial page: **Dialog**, then **Sheet** in it | nothing in the sheet is below the camera | passed on both sides, with a similar page | not done |
| 17. Trial page, upright: **Sheet**. Turn the phone to its side | the sheet has no empty strip between the rail and its content | passed with "New group", on both sides | not done |
| 18. Touch **More** in the tab bar, turn the phone to its side and back. Then the same on the trial page with **Sidebar** | the drawer is closed after the turn back | passed with both | not done |
| 19. VoiceOver and TalkBack: a row of **Settings**, **Members**, and a row of a member in a group | the reader says the name one time | not done | not done |
| 20. **Settings**, **Members**, touch a member | on iOS the content goes to about 34 pt above the lower edge, with no empty strip | passed | not done |
| 21. Trial page: touch **Error**. Then go to **Settings** with the tab bar | the page shows its error in the place of the content. The tab bar and the rest of the app work | passed, with **More**, then **Settings**. The debug binary first shows its own error screen, which **Dismiss** closes | not done |

The corrections of the faults of Android. "The state of the input" is `adb shell dumpsys input_method \| grep -E "mInputShown\|mServedView"` and the view with `focused="true"` in `uiautomator dump`. `adb shell input text` acts as a hardware keyboard.

| Step | Correct result | iOS | Android |
|---|---|---|---|
| 21a. **Do this one first.** Trial page: touch **Prompt**, `input text abc`, then `input keyevent KEYCODE_ENTER`, which closes the dialog. Read the state of the input. Then `KEYCODE_SPACE` | the view with the focus has no text and no role (`FocusPark`), or no view has the focus. Space presses nothing. Before the correction, a button got the focus and Space pressed it. Then the same on its side, where **Prompt** is a centered dialog | no such rule | passed, two times upright and one time on its side: `FocusPark` has the focus |
| 22. **Settings**, **Groups**, **New group**. Touch **Name**, so that the soft keyboard is open, type a name on the soft keyboard and touch **Save**. Read the state of the input with the drawer open. Close the drawer and read it again. Then the same with the name from `input text` | `mInputShown=false` each time, and no field of the page has the focus. Do it with and without the commit that makes the hidden input of the editor not editable outside an edit. **When it fails with that commit, the blur of the kit comes too late:** write down the view with the focus | no fault | passed with that commit, 6 of 6, with the drawer open: the input of the drawer that holds the focus has it. Read the picture or `dumpsys window`, because `mInputShown` stays true for some seconds. After the drawer closed, only step 35 read the state. Without that commit, and with `input text`: not done |
| 23. The same as step 1, with `input text abc` in place of the keys, while the dialog is open. Then `input keyevent KEYCODE_SPACE` and `KEYCODE_ENTER`, two times each | the name has no new letter, no button is pressed, and the soft keyboard stays closed. The served view is the input in the dialog, not **Name**. The same for **Drawer** and **Sidebar** of the trial page | not done | with **Dialog**, **Drawer** and **Sidebar**: no letter in "Page field", and nothing is pressed. **Failed:** with **Drawer**, a key opens the soft keyboard in later runs. "New group": not done |
| 24. Trial page: touch "Page field", then **Sheet**, which has a field with `autoFocus` | the soft keyboard stays open, and `input text abc` goes to "Sheet field" | not done | passed |
| 25. Trial page: open **Dialog**, touch "Dialog field 1", `input text abc`, `input keyevent KEYCODE_BACK` until the dialog is closed. Then `KEYCODE_SPACE` and `KEYCODE_ENTER`, two times each. Do the same with **Cancel** in place of the back button, and with **Drawer** | nothing is pressed and no layer opens. The view with the focus has no text and no role, or no view has the focus. Then `KEYCODE_TAB`: the next view that can take the focus gets it | no such rule | **Drawer** with the back button: passed. **Dialog** with **Cancel**: nothing is pressed and no view has the focus, but **failed**: the first key opens the soft keyboard. The first `KEYCODE_TAB` then gives no view the focus (one run). With a text in "Dialog field 1": not done |
| 26. Trial page: open **Drawer**, touch **Message**, wait until it is gone, then `input text abc` and `KEYCODE_TAB` | the drawer stays, and the focus goes to a control of the drawer | not done | passed. The keys opened the soft keyboard: the fault of step 23 |
| 27. On its side: **Settings**, **Groups**, **New group**, touch **Name**, then **Description**. Then with the largest text size of the system | no full-screen editor. The field with the focus, **Cancel** and **Save** are above the keyboard. The title can be away. The typed text and the focus stay when the keyboard opens and closes. Write down the height of the room | not done | not done |
| 28. On its side: **Settings**, **Security**, **Change password**, and the trial page with **Sheet** | the same | not done | not done |
| 29. Trial page: touch **Message**, then touch the text "Trial", the icon and the free part of the card, each above a button of the page | the button takes each press | not done | not done |
| 30. **Settings**, **Security**, **Set up an authenticator app**, touch **Code** | **Turn on** is above the keyboard, and one press on it works. Then the same in the sign-in that asks for the second step | not done. The page of iOS has no correction | not done |
| 31. On its side, turned left and right: the user menu of the rail | its top is below the clock, its foot is above the bar of the system, and a scroll reaches **Sign out** | not done | not done |
| 32. **New group** upright: the list of `uiautomator dump --compressed`. Then the **More** sheet | one "Close" in each. In a sheet with a title it is the button of the title, and in **More** it is "Close menu". On iOS, the list of the Xcode test | not done | passed |
| 33. On its side, turned left and right, and upright: trial page, **Full**. Touch "Full field 1", scroll, touch **Cancel** | **Cancel** is above the keyboard, with no empty strip between the two, and one press on it works. With the keyboard closed, the dialog is as before | not done | passed on both sides, with a space of about 5 dp above the keyboard. The room shows one field. The scroll and upright: not done |
| 34. On its side: trial page, **Dialog**, touch "Dialog field 1". When the title row is away, the list of the accessibility elements | one "Close": the backdrop. When the keyboard closes, it is the button of the title | not done | passed |
| 35. Steps 22 and 25 with the animations of the system off (`settings put global animator_duration_scale 0`), and with `input text abc` in "Add a person" of the drawer of a group before the drawer closes. Then the drawer of the help: open it from a help icon, close it, and press `KEYCODE_SPACE` | the same results. A drawer has no exit then, and only the later task keeps its field until the blur | no such rule | step 22: passed, 2 of 2. The drawer of a group with a text in the field: passed, the keyboard is closed and no view has the focus. The help: nothing is pressed, but nobody read the keyboard after the key. Step 25: not done |
| 36. An emulator with API 29 or older: trial page, **Dialog**, scroll it, and touch **Message** one time. Then **More** in the tab bar, and **Settings** in it | one press works each time. The keys of a hardware keyboard can go to the hidden field of the page there: this is a known limit | no such rule | not done |
| 37. Trial page: **Sidebar**, close it with a press beside it, then `KEYCODE_SPACE`. Then open it, touch a field in it, and turn the device until the screen is wide | nothing is pressed, and the soft keyboard stays closed. Known limit: after the turn the keyboard can stay open, because the sidebar goes in the task of its blur | no such rule | closed with the back button: passed. After the turn the keyboard is closed (one run), but the next key opens it: the fault of step 25. A press beside the sidebar: not done |
| 38. With the soft keyboard: **Forms**, **Rename…** in the menu of a form, 25 times in one start of the app. Then type | the keyboard opens each time with no second touch, and the letters go to the field | no such rule | first form of the correction: 2 of 3. The second form, which waits for the field: 7 of 10, and 18 of 20 with a log. In the 2 failures of the log, JavaScript got the focus of the field before the focus and the blur of the hidden input, so React Native knew no focused input. In the 18 others the order was right. Why the order was wrong is not known, see `docs/overlays.md`. The form that corrects the state, with a log, in two starts of the app (36 and 28 times): 60 of 64. The order was wrong in 4 of the 60, and the keyboard opened each time. The 4 others had the app stopped for 1 to 2.5 s: in 2 the keyboard or the event of the window came after the test had read the state, and in 2 the menu came late and the press opened no dialog. After each **Cancel** no field had the focus. Typing in this form: not done |
| 39. The same with a popover, and with a menu in a dialog, that open a dialog with a field | the same | no such rule | not done |
| 40. Touch a field, close the keyboard with the back button, open a menu and close it. Then pull down the notifications and close them | the keyboard stays closed | no such rule | first form of the correction: passed. The form of today: not done |
| 41. A rule with a schedule: touch the cron field, open the menu above it and choose **Custom…** | the keyboard opens: the menu took the focus from the field, so the kit asks for it. The letters go to the cron field | no such rule | not done |
| 42. A tablet, an editor with text: open a menu of the toolbar, choose a row, and type. 10 times | the letters go to the text each time | no such rule | not done |
| 43. A page with a field: open a menu, and close it with the back button. Wait 10 s. Then open a dialog with no field, and close it with the back button | the keyboard stays closed | no such rule | not done |

```tsx
import { LazyEditor } from '@tinycld/core/client/components/editor/LazyEditor'
import { GroupPicker } from '@tinycld/core/client/components/groups/GroupPicker'
import { PackageSidebar } from '@tinycld/core/client/components/workspace/PackageSidebar'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { Drawer, DrawerBackdrop, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { PromptDialog } from '@tinycld/core/client/ui/PromptDialog'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { useState } from 'react'
import { Button, ScrollView, Text, TextInput } from 'react-native'

const LINES = Array.from({ length: 12 }, (_, index) => index + 1)
const ROLES = ['Viewer', 'Editor', 'Manager', 'Owner'].map(label => ({ value: label, label }))
const NAMES = {
    id: 'names',
    char: '@',
    allItems: [{ id: '1', label: 'Ann' }],
    insertTemplate: '{label} ',
    onStateChange: () => {},
}

function showMessage() {
    useToastStore.getState().addToast({ title: 'Trial', variant: 'error', duration: 30_000 })
}
const showSidebar = () => useWorkspaceStore.getState().setDrawerOpen(true)
function Broken(): null {
    throw new Error('trial')
}

export default function OverlayTrial() {
    const [open, setOpen] = useState<readonly string[]>([])
    const show = (name: string) => setOpen(names => [...names, name])
    const hide = (name: string) => () => setOpen(names => names.filter(other => other !== name))
    const button = (name: string) => <Button key={name} title={name} onPress={() => show(name)} />
    const props = (name: string) => ({ isOpen: open.includes(name), onClose: hide(name) })
    const message = <Button title="Message" onPress={showMessage} />
    const page = (
        <ScrollView keyboardShouldPersistTaps="handled">
            <TextInput disableFullscreenUI placeholder="Page field" />
            <LazyEditor
                readView={<Text>Edit</Text>}
                value=""
                contentFormat="markdown"
                editorOptions={{ triggers: [NAMES] }}
                surfaceId="overlay-trial"
                canEdit
                onCommit={async () => {}}
                renderEditor={({ EditorComponent }) => <EditorComponent />}
            />
            {['Prompt', 'Sheet', 'Dialog', 'Full', 'Drawer', 'Groups', 'Error'].map(button)}
            {message}
            <Button title="Sidebar" onPress={showSidebar} />
            <PromptDialog {...props('Prompt')} title="Prompt" requiresServer={false} onSubmit={hide('Prompt')} />
            <Dialog {...props('Full')} title="Full" presentation="dialog" size="full">
                <Dialog.Body>
                    {LINES.map(line => (
                        <TextInput disableFullscreenUI key={line} placeholder={`Full field ${line}`} />
                    ))}
                </Dialog.Body>
                <Dialog.Footer>
                    <Dialog.CancelButton onPress={hide('Full')} />
                </Dialog.Footer>
            </Dialog>
            <Dialog {...props('Dialog')} title="Dialog" presentation="dialog">
                <Dialog.Body>
                    {button('Sheet')}
                    {message}
                    {LINES.map(line => (
                        <TextInput disableFullscreenUI key={line} placeholder={`Dialog field ${line}`} />
                    ))}
                </Dialog.Body>
                <Dialog.Footer>
                    <Dialog.CancelButton onPress={hide('Dialog')} />
                </Dialog.Footer>
            </Dialog>
            <Drawer {...props('Drawer')}>
                <DrawerBackdrop />
                <DrawerContent>{message}</DrawerContent>
            </Drawer>
            <Sheet {...props('Sheet')}>
                <TextInput disableFullscreenUI autoFocus placeholder="Sheet field" />
                {message}
            </Sheet>
            <Dialog {...props('Error')} title="Error" presentation="dialog">
                <Broken />
            </Dialog>
            <GroupPicker
                isVisible={open.includes('Groups')}
                excludeIds={new Set()}
                roles={ROLES}
                onPick={() => {}}
                onClose={hide('Groups')}
            />
        </ScrollView>
    )
    const sidebar = (
        <>
            <Text>The sidebar</Text>
            <TextInput disableFullscreenUI placeholder="Sidebar field" />
        </>
    )
    return <PackageSidebar sidebar={sidebar}>{page}</PackageSidebar>
}
```

### The run on iOS of 2026-12-24

- **Device:** simulator iPhone 17, iOS 26.5. **Commit:** `7efb72e7`. **Ferrobase commit:** `6fcd7676`. The debug binary. The overlays and the start ran with the bundle of `ferrobase dev`, and Security, the members, the groups, the labels, the profile and the hidden apps with a plain bundle.
- A UI test of Xcode pressed and typed. In landscape this iPhone is 874 pt wide and gets the layout of a tablet. "Tablet" is that layout here: no iPad ran.
- "In the list" is the list of the accessibility elements. Nobody listened to VoiceOver.
- Two temporary packages and two temporary pages gave the tabs, the sidebar and the overlays that no screen of the app has. They are not in the repo.

Faults. The code has a correction for each one, but for two that are open: the strip of the status bar, and the letters in another order. For the corrections on a device, see "The second run on iOS of 2026-12-24" and "The run on Android of 2026-12-24". Unit tests in `packages/core/client/ui/` prove what a document of a test can show. The strip of the status bar stays as it is: the `sheet` host ends below it, and the tab bar does not get dark either.

| Fault | Weight | Cause | Proposal |
|---|---|---|---|
| A field of the page keeps the focus below an overlay that has no field with `autoFocus`. The keyboard stays open, and its keys go to the hidden field. Steps: **Profile**, touch **Name**, touch **Choose emoji**, press keys, **Close**: the name has the keys | high | `ui/overlay/focus.ts`: on native, `useLayerFocus` does nothing with the focus when a layer opens | When a layer opens, take the focus from an input outside its container |
| In landscape on a phone, a menu or a popover turns the app to portrait. The user menu of the rail closes at once, because the rail goes away: no sign-out and no change of the server from it | high | `ui/popover/index.tsx`: `RNModal` has no `supportedOrientations`, and the default is portrait | Give it all the orientations. A trial of this worked for the user menu |
| A message and the notice of the connection are below a centered dialog and below a drawer. The press on **Dismiss notification** closes the dialog, and a drawer hides both | high | `app/_layout.tsx` draws them before the root host of `ui/overlay/host.tsx` and the portal of the drawer. The z-index counts only between siblings | Draw them after the root host |
| In landscape, the keyboard covers the lower field, Cancel and Save of a centered dialog. X and the return key work | medium | `ui/dialog/index.tsx`: only a sheet reads the height of the keyboard | Make the centered dialog smaller by the cover of the keyboard |
| In landscape, the rail stays in the list beside an open sheet, and takes a press | medium | `PackageRail.tsx` does not use `useBehindLayer` | Put `useBehindLayer()` on a View around the ScrollView, with the full height. A trial of this worked. On the ScrollView itself it has no effect |
| In development only: the proof above "Change password" does not keep the focus when the second field had it, and the keys go to "New password" | low | `<StrictMode>` of One runs the cleanup of the native effect in `useLayerFocus` while the layer opens, so `onRestoreFocus` runs. The plain bundle was correct two times of two | Run the restore only when the layer closes |
| In landscape, a sheet above a centered dialog goes to the edge beside the camera, with no inset | low | not examined | |
| The strip of the status bar does not get dark with a sheet of the frame | low | not examined | |
| The More drawer goes away at a turn to landscape, and is open again after the turn back | low | not examined | |
| The list of members and of persons says a name two times: "Admin, Admin, admin@tinycld.org" | low | The avatar has the name as its label | Hide the avatar from the reader in a row that has the name |
| A script that typed fast in a field of an overlay gave letters in another order, 4 times in about 30: "Urgent" became "Utrgen" | not known | Not found. It never occurred on a page | A person must type fast in a new sheet on a real phone |

The phone turned from portrait to landscape and back with an open sheet above a centered dialog: the typed text, the focus and the keyboard stayed, and also the text of the dialog below. A `full` dialog in portrait has its title and its X below the status bar.

The start: the start page goes to **Settings** with no package, and to the first package with one. With the server away, "The server does not answer" shows, **Change server** works, and the app goes on by itself when the server is back. A More drawer that opened during the move stays open, and its links work.

### The run on Android of 2026-12-24

- **Device:** emulator with API 37, 1080 × 2400, Gboard. **Commit:** `7947090a`, which has the corrections of the faults of iOS. **Ferrobase commit:** `6fcd7676`. The debug binary 3.3.0 with a plain bundle.
- `adb` pressed and typed. `adb shell input text` acts as a hardware keyboard. In landscape this phone is 914 dp wide and gets the layout of a tablet. "Tablet" is that layout here: no tablet ran.
- "In the list" is `uiautomator dump --compressed`. TalkBack did not run.
- Two temporary packages and one temporary page gave the tabs, the sidebar and the overlays that no screen of the app has. They are not in the repo.

The corrections of the faults of iOS:

| Correction | Android |
|---|---|
| The focus of a field of the page below an overlay | The soft keyboard closes. With an `autoFocus` field in the overlay, the keyboard stays for that field. A hardware keyboard still types in the hidden field: see the faults |
| A menu and a popover in landscape | passed: no turn, and the rows and the back button work. The user menu was not scrolled to **Sign out** |
| A message and the notice of the connection above a sheet, a centered dialog and a drawer | The message passed above all three, the notice above a centered dialog. A press on them does not close the overlay. The sheet of the notice opens above the dialog, and the back button closes only that sheet |
| A centered dialog above the keyboard | passed upright. In landscape: see the faults |
| The rail beside an open sheet after a turn | passed: it is not in the list, and it comes back with its full height |

Faults. The kit has a correction for each one but the first, whose cause is in the hidden input of the editor. For the corrections on a device, see "The second run on Android of 2026-12-24". What changed:

- The keyboard that stays after **Save**: a second possible cause is in the kit. React Native sends the blur at the end of the JS task. The removal of the views waits from its commit on, and a synchronous mount from the UI thread takes it earlier: for example a layout animation of Reanimated (`notifyDelegatesOfUpdates` in `executeLayoutAnimationsRequests`), or a state update of a scroll view (`UIManager::updateState`). This is read in the source and not seen on a device. On Android each layer that goes away now stays until a later JS task: a dialog, a sheet, a popover, a menu and a drawer, also the drawer of the help and with reduced motion. The form of a new group closes and does not go away at once. A gap stays for the sidebar when its package goes away, or when a turn makes the screen wide, while it is open (step 37).
- Keys to a hidden field: each layer has a hidden input that takes the focus and asks for no keyboard, and the app starts with a view that takes the focus and does nothing for a key (`ui/overlay/focus-holder.tsx`). Without the second one, Android gives the focus to the first button or field of the page when the view with the focus goes away while a hardware keyboard is in use.
- Landscape: the inputs refuse the full-screen editor, and the title row and the buttons get small when the keyboard leaves less than 280, and the title row goes away below 160 (`ui/sheet/surface-room.ts`).
- The card of a message: on Android a `Text` does not know `pointerEvents`, and it took the press. Each text and the icon now has a view that refuses it.
- **Turn on**: the page scrolls until the space of a button below the field shows.
- The user menu: a popover stays out of the system bars.
- "Close": the backdrop of a sheet with a title is not in the list, and also not the one of **More**. This is for iOS too.

| Fault | Weight | Cause | Proposal |
|---|---|---|---|
| "New group", a name, **Save**: the keyboard stays open above the drawer of the new group, and also after the drawer closes | high | The hidden `opener` input in `internal/lib/editor/native-host/EditorPages.native.tsx`. The focused field unmounts at once, and Android gives the focus to the first input of the window, which is this one. In a trial with `editable={false}` on it, the keyboard closed (one run) | Let the opener take the focus only while the editor uses it. `editable={false}` alone is not proved: nobody examined the editor with it |
| **Profile**, touch **Name**, **Choose emoji**, then keys of a hardware keyboard: the hidden name gets the letters, and the soft keyboard comes back | medium | `useBlurOnOpen` in `ui/overlay/hold-native-focus.ts` only blurs. The input manager of Android continues to serve the last input while no other view takes the focus | Make the inputs of the page read-only while an overlay covers them, or give the focus to a view of the overlay |
| In landscape, the keyboard opens its full-screen editor. It covers the label, Cancel and Save until **DONE** or the back button | medium | No input sets `disableFullscreenUI` | `disableFullscreenUI` in `ui/form/TextInput.tsx` is not sufficient. In a trial, the dialog was above the keyboard with its title, Cancel and Save, but its fields had no height. The dialog also needs a layout for a small height |
| A press on the card of a message does not reach the button below it. When the message is gone, the same press works | low | Not found. `internal/components/Toast.tsx` gives `box-none` for this | |
| **Set up an authenticator app**, touch **Code**: the keyboard covers **Turn on**. The return key works | low | not examined | |
| In landscape, the top of the user menu is below the clock of the status bar | low | not examined | |
| A sheet has two buttons "Close" in the list: the backdrop is the first one | low | The backdrop is a button with a label | Hide the backdrop from the screen reader when the sheet has a close button |

The phone turned with an open drawer to both landscape positions and back: the drawer and its text stayed. The More drawer goes away at a turn to landscape and does not come back.

The start: with the server away, "The server does not answer" shows, and the app goes to the first package by itself when the server is back. With the live connection held, the first package shows in about 3 seconds. A press on **More** during the start gave no result that proves something: not done.

### The second run on Android of 2026-12-24

The device and the binary of the first run, with a plain bundle of `026c6b79` and the commit `13c813b1`, which makes the hidden input of the editor not editable outside an edit. Temporary pages gave a screen with **Groups** and an open reply box, and the layers that no screen has. The steps are in the table above. Steps 27 to 31 and 36: not done.

| Step | Android |
|---|---|
| **New group** on a screen with an open reply box: a name on the soft keyboard, **Save** | passed, 8 of 8, two of them with the animations off. The keyboard closes in about half a second, and the focus is not in the web view. In one of the runs, logcat had 8 lines with `Unable to find viewState`. Nobody read which command they name |
| **Forms**, **Rename…** in the menu of a form. Type, **Cancel**, and open it again at once | the first text shows. **Failed:** the keyboard does not open |
| The link prompt of the editor. Type, **Cancel**, and open it again at once. Then the return key | the first text shows, and the keyboard opens. After the return key the editor has the focus and the link. The soft keyboard is closed, and opens at the next key |
| The session ends on the server while the drawer of a group is open, with a text in its field and the keyboard open | the sign-in shows, and the keyboard is closed |
| The same, while the app is in the background. A video of the return | each frame that was examined shows only the sign-in |
| A drawer above a centered dialog, a dialog above a drawer, a popover and a sheet from a dialog, a popover from a drawer | the new layer is at the top, and only it is in the list. The back button closes only the top one |

| Fault | Weight | Cause | Proposal |
|---|---|---|---|
| A row of a menu opens a dialog with a field: the field has the focus, and the keyboard does not open. A press on the field opens it. Seen with **Rename…**, each time in 7 runs. `v1` at `617def2b` has the same fault, 3 of 3 | medium | A menu is a window of its own. The field asks for the keyboard one time, while that window still has the focus. Logcat: `Ignoring showSoftInput() as view=… is not served`. The window of the app gets the focus 0.2 to 0.6 s after the press | Open the dialog when the window of the menu is gone, or ask for the keyboard again when the window of the app gets the focus |
| A layer closes after a touch (**Cancel**), and then a key of a hardware keyboard comes: the soft keyboard opens with no field, and stays until the back button. `v1` at `617def2b` has it too (one run) | low | After a touch, `FocusPark` cannot take the focus, so no view has it. The keyboard app still serves the last input, which is gone, and shows itself at the key | None: accepted, see below |
| **Drawer** is open and no field is in use: a key opens the soft keyboard. The first run did not show it, and each later run did. It also occurs with `show_ime_with_hard_keyboard` 0 | low | `LayerFocusHolder` is a text input. `showSoftInputOnFocus={false}` stops only the request of the app, not the one of the keyboard app (`SHOW_SOFT_INPUT_FROM_IME`) | None: accepted, see below |

**The two faults with a key stay as they are.** A comparison with plain `v1` on the same day, with the keys of `adb`:

| Step | Plain `v1` | With the kit |
|---|---|---|
| A field of the page, then the drawer of the help, then `xyz` | the letters go into the hidden name of the profile, 2 of 2, and the text was saved | the name does not change |
| The drawer of a group, then Space and Enter | the page below gets the keys: "New group" opened (1 run) | the page gets no key. Space opens the soft keyboard, 3 of 3 |
| **New group**, **Cancel** with a touch, then Space | the soft keyboard opens with no field, 1 of 2 | the same, 1 of 1 |

With a USB keyboard that `uinput` simulates, both faults also occur, with `show_ime_with_hard_keyboard` 1 and 0, but only the small button of Gboard shows. So the cost is a soft keyboard with no field for a key of a tool. No real hardware keyboard ran.

The first form of the correction of step 38 opened the keyboard in 2 of 3 runs: see step 38 for the form of today. In the other run no second request came. The back button and the notifications (step 40) kept the keyboard closed.

### The second run on iOS of 2026-12-24

The device and the binary of the first run, with a plain bundle of `d34dfee3`. Two temporary pages gave the surfaces that no screen has. "Right" and "left" are the two sides to which the phone turned.

| Step | Right | Left |
|---|---|---|
| "New group" opened upright, a name, a turn, then **Save** | the group is saved with one press | the same |
| The same, then the X | the sheet and the keyboard close | the same |
| A sheet that opens on its side, above a centered dialog, with the keyboard: the X, by its position | closes the sheet only | the same |
| The same with no keyboard, the X | closes the sheet only | not done |
| "New group" on its side (a centered dialog) with the keyboard, then **Save** | the group is saved with one press | the same |
| "New rule" on its side with the keyboard: a turn to the other side and upright | **Cancel** and **Save** stay above the keyboard | the same |
| "New rule" with a name, then the X | not done | the keyboard closes, and both buttons of "Discard changes?" show |
| A drawer of a group after a turn | the X and the buttons are clear of the camera, and **Edit group** opens above it | not done |
| A `full` dialog with fields and the keyboard | **failed**: the keyboard covers **Cancel** and **Save** | not done |

The code has a correction for the two faults below. No device ran it yet: steps 32 and 33.

After **Save** on its side, the keyboard stays for "Add a person" in the drawer of the group. This is correct: that field has `autoFocus` in the layout of a tablet. The rail was not in the list beside the open sheet.

| Fault | Weight | Cause | Proposal |
|---|---|---|---|
| On its side, the keyboard covers **Cancel** and **Save** of a `full` dialog. The X works | low: the only `full` dialogs in core are two previews | `useDialogKeyboard` in `ui/dialog/index.tsx` leaves out `full` | Use the cover of the keyboard for `full` too, before a package gets a `full` dialog with a form |
| The backdrop of a sheet is an element with the name "Close" and the full size, in the list of the Xcode test. The list of `idb` does not have it | low | The backdrop has a label | Hide it from the screen reader when the sheet has an X |

### Remove a member and delete the own account, iOS, 2026-12-24

The phone upright, the same device and bundle. A second client had a session of the member over HTTP. No package was installed, so nobody owned work. The move of the work of a package ran on 2026-12-30.

| Step | iOS |
|---|---|
| **Remove from the organization**, a part of the name, **Cancel** | the sheet and the keyboard close, the drawer stays, and no field has the focus. The cursor of VoiceOver: not possible on a simulator |
| **Give their work to another person**, choose a person, with a sign-in older than 10 minutes | the proof opens and its field has the focus |
| **Cancel** in the proof | "The work is not counted, because you gave no proof." shows with **Count again**, the chosen person stays, and the field for the name has the focus. **Remove** is off |
| The same with the password | "The person who leaves owns no work." shows |
| The full name, then **Remove** | the sheet and the drawer close, and the row is gone. The session of the member ended, and the member cannot sign in. No message shows, because no work moved |
| As a new member: **Account access**, **Delete my account**, a part of the email | the button is off. With the full email it is on |
| **Delete my account** less than 10 minutes after the sign-in | the sign-in form shows "Your account is deleted.", with no proof before. The notice is gone after a new start of the app |
| After that | the session on the second client ended, and the user cannot sign in |
| The files of the app | the file of the drafts is gone, also with a text that was not saved. No file has the name or the email. The server stays in the list of servers. The keychain was not read: after a new start, the app is signed out |

One thing stayed on the device in this run: `tinycld_theme.owner` and `tinycld_workspace.owner` kept the address of the server and the id of the deleted user, until the next user signed in. An ordinary sign-out also kept them. `lib/store-reset.ts` now removes them at a sign-out, and at the next start when the server ended the session while the app was closed. No device ran this yet: delete an account, and look for its id in these files. The id can stay in `ferrobase.user.<hash>`: Ferrobase keeps it after a session that the server ended.

## Gestures

**Since `9ac16922` (G43), the callbacks of a gesture run on the UI thread.** The date of this run is 2026-12-22. A pan gesture with no `runOnJS(true)` sets a shared value in `onUpdate`. Its `onEnd` reads `_WORKLET`, which was true on both platforms, and gives the numbers to JS with `runOnJS(fn)()`. A script made each swipe, of 1.5 s, in a plain bundle.

| JS thread | iOS: moved in | Android: moved in | Longest stop, iOS / Android |
|---|---|---|---|
| free, first run | 90 of 90 frames | 43 of 87 frames | 0 / 2 frames |
| free, second run | 67 of 89 frames | 87 of 88 frames | 1 / 1 frame |
| busy: 60 ms of each 100 ms | 81 of 90 frames | 51 of 88 frames | 1 / 1 frame |

- The saved output of each run is a screenshot of its numbers, `<platform>-trial-pan-run1.png`, `<platform>-trial-pan.png` (second run) and `<platform>-trial-pan-busy.png`. They are in `native-trial-shots/pin-9ac16922/` of the lane, not in this repo. There is no log of each frame.
- A busy JS thread does not stop the view: the longest stop is 1 frame. With `runOnJS(true)` it was 3 frames for the same swipe.
- No frame took more than 25 ms.
- The view moved at almost each update of the gesture. So the frames with no movement come from the number of updates, and the swipe tool can be the cause.
- Use this form for a new gesture. No person looked at the movement, and no real phone was used.

**The earlier run, at `9d72e487`.** A pan gesture with `runOnJS(true)` that sets a shared value from JS, as a sheet or a drawer needs. A script made the swipes. A frame callback counted the frames on the UI thread and the frames in which the view moved. This is a development bundle on a simulator and an emulator.

| JS thread | Swipe | iOS: moved in | Android: moved in | Longest stop, iOS / Android |
|---|---|---|---|---|
| free | 0.6 s | 33 of 42 frames | 15 of 37 frames | 1 / 1 frame |
| free | 1.5 s | 91 of 96 frames | 43 of 91 frames | 5 / 6 frames |
| busy: 60 ms of each 100 ms | 0.6 s | 21 of 42 frames | 17 of 34 frames | 6 / 6 frames |
| busy: 60 ms of each 100 ms | 1.5 s | 52 of 93 frames | 62 of 91 frames | 3 / 3 frames |

- The view follows the finger to the end on both platforms, and no error shows. The UI thread kept 16.7 ms for each frame, but for one run on Android (busy, 0.6 s) with a frame of 50 ms.
- On Android with a free JS thread, the gesture gave only 17 and 44 updates. An earlier swipe of 0.6 s gave 36 updates and moved the view in 34 of 36 frames. So the swipe tool can be a part of the difference.
- It is not known if this is sufficient for a sheet or a drawer. No person looked at the movement, and no real phone was used.

## Upload of a file

The date of this run is 2026-12-22, at `9ac16922`, on the simulator and the emulator, in a plain bundle. A temporary screen took a file from `One.ImagePicker`, sent it with `uploadFile`, and showed it from `fileUrl`. The server had a limit of 300 MB. For the video and the cancel, the network was slowed to 8 MB/s.

| | iOS | Android (heap of 192 MB) |
|---|---|---|
| A photo | stored, and shown from its URL | stored, and shown from its URL |
| A video of 201 MB | stored in 25 s. The app stays alive. Its memory went from 340 MB to 987 MB | refused at once: `This file is too large for this device. The limit is 50 MB.` The app stays alive |
| Cancel of a 50 MB upload | the connection closed after 10 MB | the connection closed after 32 MB |
| Second run: three uploads of 50 MB started at once | stored after 6.3 s, 12.7 s and 18.9 s, so one after the other | stored after 6.4 s, 12.7 s and 19.0 s, so one after the other |
| Second run: cancel of an upload that waits | ended at once | ended at once |
| Second run: a file of exactly the limit | 200 MB stored in 25 s | 50 MB stored in 6.3 s |
| Second run: a file 1 MB over the limit | refused after 29 ms: `This file is too large for this device. The limit is 200 MB.` | refused after 55 ms, with 50 MB in the text |

- **The first form of the code ended the app on Android.** `File.bytes()` of One keeps two copies in the Java heap, and `fetch` makes one more. The video, a file of 80 MB, and a second upload of 50 MB each ended the app with an `OutOfMemoryError` on a thread of One or OkHttp. No `catch` in JS sees that error.
- `uploadFile` now reads the file in parts of 1 MB, so only the copy of `fetch` is in the Java heap. Three uploads of 50 MB went out, two of them at the same time. Two of 80 MB at the same time still ended the app, and one of 80 MB alone was not measured. So Android refuses a file over 50 MB until G20.
- In the first run iOS had no limit. It now refuses a file over 200 MB until G20: no larger file was measured. A real phone can end an app that uses almost 1 GB. That was not tested.
- On native, `uploadFile` sends one file at a time, and the others wait. The queue is one for the app, because the memory is the one of the device. A change of the user ends the uploads of the old user, and frees their place.
- On native, one upload that gets no answer would stop all others, and the network client of Android has no time limit of its own. So the app ends a try after 2 minutes and 32 s for each MB (29 minutes for 50 MB), and the next upload goes out. The user can cancel before that. The unit tests prove it with a false clock, and no device run has tested it.
- On web the app ends an upload that made no progress for 2 minutes, also when the screen does not show the progress. After the last byte the server has 5 minutes and 1 s for each MB to store the file and to answer (28 hours for 100 GB). There is no limit on the full time. The rate of 1 MB in a second is an assumption, and nobody measured it. The file storage lane must measure how long the store of a large file takes, and also test a store that takes more than 5 minutes in each browser, because a browser can have its own limit for the answer.
- The user then sees "The upload took too long and was stopped. Try again on a faster network."
- During the upload, the user sees no progress, only the end (G20). The screen stays usable: the longest stop of the JS thread was 30 ms on iOS.
- The picker of Android gives a name such as `23.jpg`, and not the name of the file.

What is not tested yet:

- **A file over about 200 MB, on each platform.** Production will permit uploads of many GB (`files.maxUploadMb` goes up to 102,400). On web the app has no size limit of its own: the browser sends the file from the disk, at most 4 at a time. The file storage lane must test a file of more than 4 GB on web: the progress, a cancel, a loss of the network near the end, and a renewal of the token during the upload. After G20 it must do the same on native.
- **The progress on web has no automatic test in a browser.** The unit tests make the progress events by hand, because `happy-dom` has none. One run by hand in Chromium gave 26 steps in order for 50 MB. The lane 1b adds an e2e test, with its file field.

## The avatar

- **Date:** 2026-12-23. **Commit:** `cd69512c` with the corrections below. **Ferrobase commit:** `b2088dee`.
- **iOS:** simulator iPhone 17, iOS 26.5, and simulator iPhone SE (3rd generation) for the small screen. **Android:** not run.
- The debug binary with `ferrobase dev`. A UI test of Xcode made the taps, the drags, the pinch and the turns. The taps of `idb` do not work with Xcode 27.2 (`SimulatorKit is required for HID interactions`).
- The pictures were made for the run: a grid with numbers, so that a turned or moved picture is easy to see.

| Step | iOS |
|---|---|
| Initials, colors, emoji, Remove | works, after a correction (the first tap on an emoji) |
| The sheet with the library and the camera. Cancel of each | works |
| An upright photo with EXIF orientation 6, a HEIC, a photo of 48 megapixels | works: upright, stored, and the app stays alive |
| A panorama of 12000x3000 | opens upright. It was not saved |
| Pinch, drag, + and − | works: no empty edge, a stop at 1 and at 8 |
| A drag down in the frame, slow and fast, at zoom 1 and 2.8 | works: the sheet does not close |
| Save, and Reposition | works: the same part in the circle, in the More drawer and in the frame |
| Save, leave at once, and come back | works: the new photo shows |
| Save while the server is stopped | works: a message, and the old photo stays |
| A transparent PNG | the color of the avatar shows behind it |
| A transparent WebP | a white ground |
| A turn of the phone with the dialog open | works, after a correction |
| iPhone SE, upright and on its side | works: the full dialog shows, and the crop stays |
| Labels and groups: open, add one, delete it | works |

Broken, and corrected:

- **The link set in the repo was old:** it had no photo picker, so the native build stopped. It has the group `photos` now. The fingerprint of an iOS release binary changes with it.
- **The copy of the picker stayed in the cache, with the full size of the photo.** The app now deletes it when the picture is ready. After a save, a cancel, a failed save and a leave of the screen, no picture stays.
- **An open dialog stayed above the next page.** On native, the page below stays mounted. A Dialog and a Sheet now close when the path changes, as a Drawer does.
- **A turn of the iPhone 17 lost the crop,** because the sheet changed to a centered dialog. Web had the same defect. Since then, an open dialog keeps its form at a turn: see `docs/overlays.md`.
- **After a search, the first tap on an emoji only closed the keyboard.**
- **The swipe that closes a drawer ran on the JS thread,** with a warning of the gesture library. Its callbacks are worklets now.

Not run, or not known:

- **The photo of a camera.** The simulator has no camera: the question for access and the camera screen show, but no photo comes.
- **VoiceOver.** The accessibility tree has "Picture in its frame" with its four actions. A person must listen to the spoken texts, do the actions, and find if VoiceOver reaches the page behind the sheet.
- **The feel of the pinch and the drag.** A script made them. A person must try them on a real phone, also for a delay.
- Airplane mode: a stopped server took its place.
- A photo that is ready only after the user went to another page: a unit test proves that it is released. No device run did it.
- In development, `useLiveQuery` gave a warning one time on the groups screen: 22.9 ms to make the key of the query in one render. The computer had a high load. It was not examined.

## The file pickers

The date of this run is 2026-12-23, at `b2088dee`, on a simulator iPhone 17 with iOS 26.5. The debug binary used the bundle of `ferrobase dev`. A temporary page called `pickFiles` of `usePickFiles()` and showed each result. A script pressed. Android ran on the same day in the same way, on an emulator with API 37.

| Step | iOS | Android |
|---|---|---|
| The default sources | the sheet shows three rows and rests on the tab bar | the sheet shows three rows |
| A press beside the sheet, or a swipe down (iOS) or the system back (Android) | `[]` | `[]` |
| Photo library: one photo, then two photos and a video | the files come in the order of the selection | the same |
| Photo library with `image/*` | shows no video | shows no video |
| Photo library with `multiple: false` | the press on a photo ends the choice, with one file | a second press replaces the first, and "Done" ends the choice, with one file |
| Documents: one file, also with `multiple: false` | one file, with its own name | one file, with its own name. `multiple: false` was not run |
| Documents with `application/pdf` | opens with no sheet. A text file is gray and a press does not select it | opens with no sheet, and shows only the PDF |
| The control to close the library or the documents, a swipe down on them (iOS), or the system back (Android) | `[]` | `[]` |
| Camera, permission refused | the toast "Camera access required" and `[]`. The next time there is no question of the system, only the toast | the same toast and `[]`. After one refusal, the system asks again |
| Camera, permission given | the camera opens. Its control to close gives `[]` | a photo comes as `IMG_<uuid>.jpg`, and `uploadFile` stores it. The system back gives `[]` |
| A public page (`/p/...`) | the sheet rests at the bottom of the screen, above the home indicator. A press beside it, a swipe and the choice of a photo work | the sheet, a photo, a document and the camera work with no user |
| `uploadFile` of two photos, a video and a PDF | each has an id, and the size of the server is the size of the result | the same, and the server has the same bytes (SHA-256) |

- The sheet stays open below the system picker, and closes after it. A new request after each of these cases works.
- The library gives a name such as `IMG_<uuid>.png`, and not the name of the photo.
- The type of the server can be another one than the type of the picker: for one video the picker gave `video/mp4`, and the server found `video/quicktime`.
- The simulator of Xcode 27.2 opens the screen of the camera, but its shutter did nothing. So on iOS a photo from the camera was not tested.
- Not run: a camera that the user refused two times on Android, many documents in one choice, a real phone, a tablet, a release bundle.

## Download and save of a file

The date of this run is 2026-12-23, at `b2088dee`, on a simulator iPhone 17 with iOS 26.5. The debug binary used the bundle of `ferrobase dev`. A temporary page called `downloadFile`, `downloadFromUrl` and `saveFile`. A script pressed. Android ran on the same day in the same way, on an emulator with API 37.

| Step | iOS | Android |
|---|---|---|
| An image with the name `Ü 100% #1? photo` (iOS), `Müller Foto 😀` (Android) | the share sheet shows the name and the type. "Save Image" asks for the permission, and the image is in Photos | the file has the name on the disk, and the sheet opens. No target saves it on the device (G95) |
| A PDF with the name `Q1/Q2 report` | the sheet shows `Q1_Q2 report`. "Save to Files" gives the same bytes | the sheet shows `Q1_Q2 report.pdf`, and Print shows the page |
| A stored file of 100 MB, the limit of the server | the file on the disk has each byte | not run |
| 150 MB and 600 MB from a second server | the sheet shows the file | **the first form of the code ended the app after 72 MB.** After the correction, both have their full size on the disk |
| 150 MB from a server that does not know `Range` | works | **ended the app** after 17 MB, and after 43 MB with a server of about 10 MB/s. Now refused over 8 MB. The refusal was not run on a device |
| The sheet closed with no choice | no message | no message |
| A connection that is cut, and a file that is not there | one toast each, and no part of the file stays | the same |
| Two downloads at once | the second sheet opens after the first one closes | the same |
| `saveFile` from a row of a menu | the sheet opens after the menu closes | not run |
| A download of 12 s, with the app in the background after some seconds | the sheet opens when the user comes back | not run |
| The downloads of an earlier start of the app | not run | two old directories went, and a recent one stayed |

The memory of the app on Android, before the download and at its highest (`dumpsys meminfo`):

| Download | Full app (PSS) | Java heap | Result |
|---|---|---|---|
| 150 MB, the first form | 818 MB, not read at the end | 20 MB, 106 MB | the app ended |
| 150 MB, corrected | 800 MB, 828 MB | 19 MB, 43 MB | the sheet opened |
| 600 MB, corrected | 792 MB, 843 MB | 16 MB, 53 MB | the full size is on the disk |
| 150 MB with no `Range` | 803 MB, 858 MB | 18 MB, 75 MB | the app ended |
| 150 MB with no `Range`, about 10 MB/s | 803 MB, 869 MB | 11 MB, 82 MB | the app ended |

- **On Android, `fetch` of One ends the app in a large download (G94).** The error is an `OutOfMemoryError` on a thread of OkHttp, and no `catch` in JS gets it. So `downloadToFile` calls `gc()` of Hermes after each part of 8 MB. One call took about 38 ms in a debug binary. Hermes has `gc` in a release build too, by its source, but no release build was run.

- **`fetch` of One has no backpressure.** With one request, 600 MB from the same computer raised the highest memory of the app from 698 MB to 1.3 GB. With one request for each 8 MB it went from 676 MB to 725 MB, so `downloadFile` does that.
- A server that does not know `Range` still gets one request for all, as the route of a share link until G63. Android refuses such a file over 8 MB.
- iOS can stop an app in the background before a long download ends. The user then sees the toast for a server that could not be reached. This was not tested.
- In Chromium, the same page gave each file as a download, and the app stayed open. Safari and Firefox were not run.
- Not run: a server with a bucket, a real phone, a tablet, a release bundle.

## The decimal sign of the region

The date of this run is 2026-12-23, on the same simulator, with the region Germany. `new Intl.NumberFormat().format(1.5)` gives `1,5`, with the device in English and in German. In Settings, Storage, the text `1,5` in the limit gives 1.5. The app has only English, so `Intl` has the locale `en-DE` in both cases.

**On Android the same step failed, before the patch of G96.** The emulator had API 37, and the app had the language `en-DE`. `Intl` gives `1,5`, and the comma of the keyboard becomes a point in the field. But the digits and the delete key did nothing, also with `en-US`. The patch corrects this: see "A field for numbers on Android". `1,5` in the limit was not run again with the patch.

## The form builder

The date of this run is 2026-12-23, at `b2088dee`, on a simulator iPhone 17 with iOS 26.5. The debug binary used the bundle of `ferrobase dev`. Maestro pressed. **Android was not run.**

| Step | iOS |
|---|---|
| New form | the name has the focus |
| Add two fields, "Move up" in the field sheet, Save, close and open the form | the order is saved |
| The back button of the header, or a swipe back, with changes that are not saved | asks "Discard changes?" |
| More, then Settings, with changes that are not saved | no question. The editor stays below, and a swipe back shows the changes |
| Back after Save | no question |

- Not run: a drag of a field, a real phone, a tablet, a release bundle.
- **Owed on iOS and Android: a late refusal.** Unit tests have it, with the real navigators and no device. Make the server slow, change a form on a page of the settings to a value that the server refuses, press Save, and open another page at once. The new page must show one message, "Something went wrong in the form you left". Then go back before the answer: the error must show in the form, with no message.
- `idb` cannot press on the simulator of Xcode 27.2: it does not find `SimulatorKit`.

## The rule builder

The date of the iOS run is 2026-12-23, at `b2088dee`, on a simulator iPhone 17 with iOS 26.5. The debug binary (fingerprint `ab216b98563a30ac7ac5`) used the bundle of `ferrobase dev`. Maestro pressed. For the Android column, see "The Android run".

To run it: start `ferrobase dev` with `--seed --env test-rules`, sign in, and open Settings, then Rules.

| Step | iOS | Android |
|---|---|---|
| Phone: "New rule" and "Edit" open a sheet. No error | works | works |
| Tablet: "New rule" opens a dialog in the center. No error | owed | owed |
| Type a name, and pick the trigger, the field, the test, the value and the action from their menus | works | works. The test stayed at "contains" |
| Save with an empty part: the errors show at the parts and above the buttons | works | works |
| Save a full rule: the sheet closes, and the rule is in the list | works | works |
| Turn the device with a typed name: the text stays | works. The page changes to its wide form, and the sheet stays a sheet | works, on both sides |
| With a typed name, open another page with a link: the builder hides with no question. On the way back, it shows with the text | works, with `simctl openurl` | works, with `am start` and the back button |
| The same with a push | owed | owed |
| With a typed name, "Cancel", a swipe down, or a swipe back: asks "Discard changes?" | works | works with "Cancel", the X and the back button. A swipe: owed |
| Change and delete a rule | works, at `cfa6f47d`: see the next section | the change works. The delete: owed |
| Change the order of the rules, with a drag and with the arrows | works, at `7e7ab59c` | works |
| "Run now" in the menu of a rule: its actions run | works, at `7e7ab59c`. A notice shows, and the rule says "Ran just now" | works |
| "Run history" in the menu of a rule: the run and its actions show | works, at `7e7ab59c`: "Matched" and "Done Send me a notification" | works |
| The picker of a record, with its search field and the keyboard open: the rows are above the keyboard, and one press picks a row | works, at `7e7ab59c`. The menu ends at the keyboard. A row below the edge came into view with a scroll | works |

- The rows at `7e7ab59c` are from the third run: see "The third iOS run".
- At `b2088dee`, a menu that hangs from the top edge above the sheet was not in the accessibility tree on iOS. At `cfa6f47d` it is: see the next section.
- Not run: a real phone, a release bundle.

### The second iOS run, with the software keyboard

The dates of this run are 2026-12-23 and 2026-12-24, at `cfa6f47d`, on the same simulator. The debug binary has the fingerprint `4768871a3dd1abaf30d6`. A step of this table is owed on Android, unless "The Android run" has it.

To turn the simulator of Xcode 27.2: `xcrun devicectl device orientation set --device <udid> landscapeLeft` (or `portrait`). The step `setOrientation` of Maestro does nothing.

| Step | iOS |
|---|---|
| Make, change and delete a rule | works |
| Portrait, with the keyboard: the focused field, the errors and the buttons | in view. A low field comes into view when it gets the focus |
| Turn to landscape with the keyboard open | the text, the focus and the keyboard stay, and the buttons are in view. About 47 points stay for the fields, and a scroll reaches each of them. The focused field can be out of view: fault 1 |
| The same after a refused save | "Not saved. Correct the errors above." and the buttons are in view. The list of errors is at the end of the scroll |
| A refusal of the server after the submit, for a field and for the whole rule | shows at the field and in the list |
| A condition with a number: the keyboard for numbers, and `12x` | works. `12x` gives "enter a number". **The save of a number is owed**, see below |
| The menus of the field and of the test, which hang from the top edge | their rows are in the accessibility tree, and nothing behind them is |
| A swipe back during a slow save | no question. The page stays, and the save ends. The question "Leave during the save?" was not seen |
| "New label" with the keyboard, turned to landscape, then Save | works, with fault 1 |
| "New group" with the keyboard, in portrait | works |
| The preview of a web form, opened in landscape and turned to portrait | **fails**: fault 2 |
| AI classification: a number field with the keyboard, a bad value, Save | works. The focused field is above the keyboard, there is one scroll, and Save works at the first press |

A server between the app and `ferrobase dev` held or refused the writes. It also gave the name of a user to the app as a number, because no installed trigger has a number field and `core:form-submitted` is not offered yet. The real server has a text there, so it refused the save of that condition. A rule with a text condition was saved.

Faults that this run found:

1. **After a turn with the keyboard open, the focused field is cut or out of view** until the user types or scrolls. iOS scrolls to a field when it gets the focus, and nothing in the body of a sheet does it after a change of the size. Open: see "Open items" in `CONVERSION.md`.
2. **The preview of a web form, turned from landscape to portrait, is below the status bar.** Its title is behind the clock, and a press on its close button does nothing. "Done" closes it. The dialog stays a dialog after the turn, and a `full` dialog filled the window with no safe area. Corrected in the code: the dialog now keeps its content in the safe area. The test found a second fault: with a selected field, the turn opened the sheet of that field above the preview, and its backdrop took the press on the close button. The sheet now waits until the preview closes. `web-form-builder-fields.spec.ts` tests both in Chromium. Both work on the simulator at `7e7ab59c`: see the third run.
3. **In landscape, the rail stays in the accessibility tree beside an open sheet.** `PackageRail` did not call `useBehindLayer`, as `MobileTabBar` does. Repaired with `FrameBar` around the rail (`WorkspaceLayout.tsx`). On 2026-12-24, the rail was not in the list beside an open sheet on the iOS simulator and on the Android emulator.
4. **A save that gets no answer in time showed a text for developers** ("the write may or may not be stored"). Each new save of a new rule also made a new id, so a second save after a lost answer made a second rule. Corrected: the draft has one id, and `rules.spec.ts` tests it. It works on the simulator at `7e7ab59c`: see the third run.

- Not run: VoiceOver, a tablet, a real push, a real phone, a release bundle.

### The third iOS run

The date of this run is 2026-12-24, at `7e7ab59c` of `v1`, on a simulator iPhone 17 with iOS 26.5. The debug binary has the fingerprint `4768871a3dd1abaf30d6`. A step of this table is owed on Android, unless "The Android run" has it. `landscapeLeft` and `landscapeRight` are the names of `devicectl`. With `landscapeRight`, the notch is on the right.

| Step | iOS |
|---|---|
| The preview of a web form (a `full` dialog), opened in landscape: portrait, `landscapeLeft` and `landscapeRight` | works. It is clear of the notch in all three. Close works in portrait after a turn, and in `landscapeRight` |
| The same with a selected field, then a turn to portrait | works. No "Field" sheet is above the preview. It opens after Close |
| The same with the keyboard, in `landscapeLeft` | works. The input is in view. "Done" is below the keyboard until a drag closes the keyboard |
| A sheet, opened in portrait and turned to `landscapeRight` | **fails**: fault A |
| The rule builder, opened in landscape: the notch | works, on both sides |
| The same with the keyboard | **fails**: fault B |
| Save a new rule, open it, change it, save again. The same for a label | works. Each has one insert and one update, with the same id |
| A new rule and a new label whose save gets no answer, then a second save | works. The text is "The server did not answer. Your change may be saved: look before you try again." The second save is an update of the same id, and there is one record |
| A swipe back during a slow save | no question, as in the second run. The page stays |

PR 629 of lane 1a corrects faults A and B in `ui/sheet/index.tsx` and `ui/dialog/index.tsx`. Lane 1a proved both on the simulator with its own surfaces. The rule form and the label form were not run again. One gap stays for lane 1a: in a `full` dialog with fields, such as the preview of a web form, the keyboard covers the buttons.

- **A. In `landscapeRight`, the buttons at the right edge of a sheet do nothing.**
    - Steps: in portrait, open "New rule" or the preview of a web form, and fill it. Turn to `landscapeRight`. Press Save, or Close.
    - Result: nothing occurs, and no write goes to the server. Seen one time for Save of a rule, and one time for Close of the preview. After a turn to portrait, the same Save works. In `landscapeRight`, a press on a tab far from the notch works.
    - Place: `ui/sheet/index.tsx` reads only the insets at the top and the bottom, so the sheet goes to the edge of the glass, at 874 of 874 pt. Save is at 802 to 854 pt.
    - **Not known: why iOS takes the press there.** It is the place of the island. Nobody examined it.
- **B. A dialog in the center does not make room for the keyboard.**
    - Steps: in landscape, open "New rule". The name has the focus, and the keyboard is open.
    - Result: the keyboard covers the dialog from 194 pt, and Save is at 324 to 368 pt. After Close, the two buttons of "Discard changes?" are below the keyboard too. After a drag closes the keyboard, all works. The number of tries was not recorded.
    - Place: `ui/dialog/index.tsx` has a highest size of 90 % of the window, and does not measure the keyboard. The sheet does (`ui/sheet/keyboard-cover.ts`).

Small:

- In the rule builder, the heading "Please fix the following errors:" is above the text of the lost answer. There is nothing to fix. Corrected in the code after the Android run: no device ran it yet.
- Fault 1 of the second run is still there. After a turn to `landscapeLeft`, the title with the focus was out of view.

Owed on iOS:

- Fault A: Save of a rule, and Close of the preview, in a sheet that turned to `landscapeRight`. On a build with PR 629.
- Fault B: Save, and the two buttons of "Discard changes?", in the rule builder opened in landscape with the keyboard. On a build with PR 629.
- The question "Leave during the save?": not seen in two runs.
- The save of a number in a condition: not possible yet, because `core:form-submitted` is not offered, and no other trigger has a number.
- "New label", opened in landscape.
- A save that does not arrive at the server, then a second save.
- A lost answer for a rule with a webhook and a secret. This run had a rule with a notification.
- VoiceOver, a tablet, a real push, a real phone, a release bundle.

### The Android run

- **Date:** 2026-12-24, 07:20 to 07:42.
- **Device:** emulator with API 37, 1080 × 2400, Gboard, light mode.
- **Binary:** the debug binary 3.3.0, fingerprint `197e67fb4a73ba25ab7e`.
- **Bundle:** `ferrobase dev` at `a48c9b4d`, which is kit 6 (PR 651) on `617def2b` of `v1`. **Kit 6 was not on `v1` at that time**, so this run does not prove `v1`.
- `adb` pressed and typed. "Left" is `user_rotation 1`, with the camera on the left. "Right" is `user_rotation 3`.

| Step | Android |
|---|---|
| "New rule", opened on its side (left) with the keyboard: Name, Title, Link, "Cancel" and "Save" (fault B) | works. Each one comes above the keyboard. The title row goes away while the keyboard is open. The keyboard was closed when "Discard changes?" showed, and both its buttons show |
| "New label", the same | works, and "Save" saves the label |
| "New rule", opened upright and turned to the left and to the right (fault A) | works. "Save" with the keyboard on both sides, and the X with no keyboard on both sides |
| Save a new rule with a trigger, a condition and an action, open it, change its name, save again | works: one insert and one update |
| The back button: with a menu open, with a draft, in "Discard changes?" | closes the menu only, asks "Discard changes?", closes the question only |
| The back button, the X and a swipe down during a slow save | nothing occurs, and the save ends |
| A link to another page during a slow save | no question. The page opens, and the save ends |
| A new rule whose save gets no answer, then a second save | works. The text shows after about 62 seconds, and there is one rule |
| A webhook with a secret: save it, and open the rule again | "Saved. Enter a new one to replace it." shows. No message from the server to the app had the secret |
| The keyboard after "Cancel" and "Save" of a group and of a rule, upright | closed |

Faults that this run found, both small:

- The heading "Please fix the following errors:" above the text of the lost answer. Corrected in the code: no device ran it yet.
- In light mode, the icon of an `info` message, such as the one of "Run now", has almost the color of the card. The place is `VARIANT_COLORS` in `internal/components/Toast.tsx`. Open: lane 1a corrects it.

A debug warning of `useLiveQuery` showed on Rules. Its cause was the query of the last runs, which had no `queryKey`. Corrected.

Two known faults of kit 6, from lane 1a. This run did not test them:

- A row of a menu that opens a dialog with a field, such as "Rename" in the list of forms: the field has the focus, but the keyboard does not open.
- After "Cancel" with a touch, the first key of a hardware keyboard opens the soft keyboard with no field.

**Owed on Android:**

- A condition with a number.
- "Discard changes?" of the label form.
- The label form on its side, with the camera on the right.
- TalkBack on the error text. It ran, but `adb` cannot read what it says, and `input tap` does not go through its touch mode. A person must listen.
- All of our forms again, when kit 6 is on `v1`.
- The delete of a rule, a second save after a save that does not arrive, a tablet, a push, a real phone, a release bundle.

To do it again, from the app directory. `S` is the serial of the emulator:

```sh
ferrobase dev --app . --data <new directory> --port 8081 --native android --seed --env test-rules
adb -s $S reverse tcp:8081 tcp:8081
adb -s $S shell am start -n org.tinycld.app/.MainActivity
adb -s $S shell am start -W -a android.intent.action.VIEW -d tinycld://a/settings/rules org.tinycld.app
adb -s $S shell settings put system accelerometer_rotation 0
adb -s $S shell settings put system user_rotation 1
adb -s $S exec-out uiautomator dump --compressed /dev/tty
adb -s $S shell dumpsys input_method | grep mInputShown
```

- In the app, use the server `http://127.0.0.1:8081`. The port must be the same on the device and on the computer.
- To lose or hold an answer, put a WebSocket proxy on another port, give that port to `adb reverse`, and use it as the server in the app. It drops or holds the `writeResult` message.
- Before the run, write down `accelerometer_rotation`, `user_rotation` and `adb reverse --list`. Set them back after it, and remove your server in the app.

## The search

**It ran only on an iOS simulator (2026-12-30).** `tests/e2e/search-palette.spec.ts` covers the web at both sizes. No package of the app gives a search yet, so put `searchalphastub` and `searchbetastub` of `tests/fixtures/packages/` in `packages/` of a copy of the app.

| Step | Correct result | iOS | Android |
|---|---|---|---|
| Phone: More, then Search | the search has the full screen, its top line is below the camera, and the keyboard opens | passed, 2026-12-30 | owed |
| Safari on an iPhone: the same | the keyboard opens with no second touch | owed | - |
| Type a word at once | no letter gets lost | passed, 2026-12-30 | owed |
| `minutes`, then scroll to the last row | the list ends directly above its note, and the note directly above the keyboard, with no empty band. One touch on the row opens its record, and the keyboard closes | passed, 2026-12-30 | owed |
| The same with the phone on its side | the same, and the list still shows a row | 2026-12-30: one or two rows show above the keyboard. The scroll to the last row: not done | owed |
| ⌫ with no text after a label | the label goes away. A label also goes with one touch | passed, 2026-12-30 | owed |
| The back button. The first press closes only the keyboard | the search closes | no button | owed |
| Turn the phone with a typed text | the text stays, and nothing is below the camera | passed, 2026-12-30 | owed |
| Tablet: Search in the bar at the left | a dialog opens, and the label of the open app is in it | owed | owed |
| Tablet with a keyboard: `/` outside a text field | iOS: the search opens, and the field does not get the `/`. Android: nothing, because the app gets no shortcut there | owed | owed |
| Tablet with a keyboard: open the search with a touch, type a word, then ↵ at once | the first row of that word opens, when it comes | owed | owed |
| VoiceOver and TalkBack | after a search it reads the number of results and the notes one time. Each row is a button, and a label reads "Remove" and its name | owed | owed |
| Airplane mode, then a word | after 5 seconds a note names each app that did not answer | 2026-12-30: passed with a paused server in place of airplane mode. The 5 seconds were not measured | owed |

## The page of a share link

**Nothing of it ran on a device.** `tests/e2e/public-share.spec.ts` covers the web, also at the size of a phone. No package of the app has a share link yet, so put `sharestub` of `tests/fixtures/packages/` in `packages/` of a copy of the app. Its owner page makes a link only in a browser: make the link there, and open the path `/sharestub/share/<token>` in the app.

| Step | Correct result | iOS | Android |
|---|---|---|---|
| Open the link of a picture | the picture shows. The server sends `Cross-Origin-Resource-Policy: same-origin` with it, which must not stop a native app | owed | owed |
| Open the link of a PDF and of a text | both show | owed | owed |
| Open the link of a video | the card with the name, the size and "Download" | owed | owed |
| "Download" of a file below 8 MB | the share sheet opens with the name of the file, and the link counts one download | owed | owed |
| "Download" of a file above 8 MB | iOS: the share sheet. Android: "This file is too large to download on this device." | owed | owed |
| Leave the page open for 11 minutes, then open another picture of the same link | it shows | owed | owed |
| Close the link, put the app in the background, and open it again | "Link not available" in the place of the picture | owed | owed |
| After that: airplane mode, then open the link again | the picture does not show from a store of the phone. Look also in the files of the app: the picture viewer can keep a picture on the disk | owed | owed |
| Airplane mode with the picture open, then back to the app | the picture stays, and a line says that the server could not be asked | owed | owed |
| Portrait and landscape | the name and "Download" are below the camera and beside it | owed | owed |
| VoiceOver and TalkBack | the name is a heading, and the button reads "Download" and the name | owed | owed |

And in Safari, on a Mac and on an iPhone: a video usually does not play, because the server gives no ranges (G63). The page must then show "Could not show this file." with "Download", and not an empty player.

## Notifications of the phone

**What each level can prove:**

| Level | It proves | It cannot prove |
|---|---|---|
| Vitest, with real servers and a fake of `One.Notifications` | The registration and its order, the sign-out, two users, two servers, the rules for a press, the planned notifications | That the phone does what the fake does |
| The simulator of iOS | The dialog, the settings, planned notifications, and a push that `simctl push` gives to the app | The way over Apple |
| The emulator of Android | The dialog, the settings, planned notifications. With Google Play and a Firebase project, also a push | A push on Android 6 to 12 of a real maker |
| A real phone, with credentials | All | - |

For now, nobody tests a real push. The checks on the emulator and the simulator are sufficient for this change.

**On the simulator and the emulator** (owed, all of them):

| Step | Expected | iOS | Android |
|---|---|---|---|
| A push with the app stopped (`simctl push`). Press it | the app opens the page, one time. With the id of another user, it opens no page | owed | not possible (G128) |
| A server that gives no answer: sign out, and close the app in 3 s | the sign-in shows at once, and also after the next start | owed | owed |
| The permission is on, but the phone has no token | Settings → Notifications says that the phone is not registered, with "Try again" | owed | owed |
| Sign in on two servers. Stop the first server, then select "Remove server" for it | the server leaves the list when the key store answered, with no wait for the server. After you start it and add it again, sign-in works | owed | owed |
| Plan a notification, sign out before its time | nothing shows | owed | owed |
| Android 12 or older: sign in, then open the settings of the app | the channel "Notifications" is there | - | owed |
| Sign in on a new installation | no dialog of the system | owed | owed |
| Open the bell | "Get your notifications on this phone", with "Turn on" | owed | owed |
| "Turn on", then allow | the dialog of the system one time, then the text goes away. Settings → Notifications says "This phone shows your notifications." | owed | owed |
| A new installation: refuse | Settings → Notifications has "Open settings". It opens the settings of the app, and after the change there the text changes when the app comes back | owed | owed |
| A push for the user while the app is open, in the background, and stopped. Press it | a banner. The press opens the page one time, also after a reload of the JavaScript | owed | not possible (G128) |
| The same with the id of another user in `user` | no banner in the open app, and a press opens no page | owed | not possible (G128) |
| Sign out, press an old notification, sign in as its user | the page opens after the sign-in. As another user, it does not | owed | owed, with a planned one |
| Plan a notification for 1 minute, close the app, press it | it shows, and the press opens the page | owed | owed |

**On a real phone** (owed). The server needs `FERROBASE_PUSH_TRANSPORT=send`, the three values `push.apns.*` with the secret `push.apns.key`, and the secret `push.fcm.serviceAccount`. The Android binary needs `google-services.json` of the same Firebase project.

| Step | Expected | iOS | Android |
|---|---|---|---|
| Mention the user from a browser, with the phone locked | the push shows on the lock screen in some seconds | owed | owed |
| The same, with the sound on | the phone makes its default sound | owed | owed |
| Send one notification two times, as a new try of a push does (G109: `tag` is the id of the row) | the phone shows one notification | - | owed |
| Sign out on the phone, then mention the user | no push. "Your phones" in the browser has no row | owed | owed |
| Airplane mode, sign out, network on, sign in as a second user, mention the first one | no push | owed | owed |
| "Remove" beside the phone in the browser, then mention the user | no push, until the app starts again | owed | owed |
| A build from Xcode and one from TestFlight | each gets its push: the two use two services of Apple | owed | - |

## Hardware keyboards in the search

What a hardware keyboard does, from the code of today (not from a run):

- **↵ opens the first row, and ⌫ removes the last label.** The native text field tells the app only of these two keys and of the characters.
- **↑ and ↓ do not move the selection**, on iOS and on Android. A touch opens another row.
- **Esc does not close the search.** On iOS, `ShortcutsProvider` compares the key with the key codes of Android, and iOS has other codes. Android gives the app no shortcuts. The close button closes the search, and on Android the back button too.

## The iOS run of 2026-12-30

Simulator iPhone 17, debug binary, `ferrobase dev`, a new data directory, and the packages `notestub`, `automationstub`, `formsstub`, `searchalphastub` and `searchbetastub` of `tests/fixtures/packages/`. The simulator has no VoiceOver: the list of the accessibility elements shows names, roles and their order, and not where the cursor goes.

| Step | Result on iOS |
|---|---|
| Groups: make one, change its name, add a person, delete it | passed |
| Invite a member and a guest: a bad address, the link, **Copy link** | passed. The button and the error text are above the keyboard |
| Role member → guest → member | passed. The groups go at once, and a group from after the change stays |
| Disable a person, then enable | passed. The other session ends, and a sign-in is refused |
| Remove a person, with a new owner and with a proof | passed, but see the first fault below |
| Remove a person who owns records of a package | passed. The dialog counts the records (`notestub`), and the new owner has them after it |
| Delete the own account with a proof | passed |
| Change the password. The authenticator: a wrong code, the codes, new codes, **Turn off** | passed, but see the second fault below |
| **Sign out everywhere**, also with a paused server | passed. "The server did not confirm yet" shows at once, and after about 62 seconds that the other devices can still be signed in |
| Sort the apps with a drag | passed. The row lifts in its place, follows the finger, and the order stays after a new start |
| A `full` dialog on its side (the preview of a form) | passed. One **Close**, and the field is above the keyboard. The button **Done** needs a scroll |
| The colors of a switch that is off | passed. Contrast to the page: 4.76:1 light, 3.78:1 dark |
| The list of the elements with an open sheet, drawer, menu or dialog | passed. Only the elements of the layer are in it |

Faults. The corrections ran on the simulator and on an Android emulator (API 37) on the same day:

| Fault | Cause and correction | Proof on a device |
|---|---|---|
| **Remove a person:** with the keyboard open, the results of "Find the new owner" are behind the button row | The body of a sheet and of a dialog did not scroll to what is below the field. Now it does, also after a turn of the phone (`internal/components/LayerScrollView.tsx`) | passed on both |
| **The first setup of the authenticator:** the heading "Save your recovery codes" is behind the title bar. On Android, TalkBack goes to "Back to the settings" | The page keeps its scroll place, and a reader gives no cursor to a view that is out of sight. Now the heading comes into sight, and a scroll of TalkBack in the next 500 ms is taken back (`internal/lib/show-in-scroll.ts`) | TalkBack: 4 of 4. In sight on iOS |
| **Android, the choice of the new owner:** the cursor of TalkBack goes to another text of the dialog | The search field goes away with the focus. React Native makes each text that changes focusable for a moment (`resetDelegate` in `ReactTextViewManager.updateExtraData`), and Android gives the focus to such a text when no view has it. Now the hidden input of the layer takes the focus first (`holdLayerFocus` in `ui/overlay/focus-holder.tsx`). To wait for the end of the keyboard alone was correct in only 2 of 4 runs | TalkBack: 10 of 10 |
| **Android, a layer is open and the user starts the app again from its icon:** the keyboard opens with no field on the screen | Android opens it for the hidden input that holds the focus of the layer. Now the app closes it | 5 of 5, and 5 of 5 that a field gets its keyboard back |
| **Members and the audit log:** a search with the keyboard open does not scroll to its last rows | The list did not make room for the keyboard | passed on both |

Only a real phone can prove: the speech and the cursor of VoiceOver, the offer of a password manager, an authenticator app on the same phone, a push, the airplane mode, and how the drag feels.

## The live documents run of 2026-12-31

The iOS simulator and an Android emulator, debug binaries, `ferrobase dev`, and a browser as the second user. The page is the one of the package `livestub` of `tests/fixtures/packages/`, which was linked into `packages/` for the run. A TCP proxy between the devices and the server made the outage.

| Step | Android | iOS |
|---|---|---|
| Open the page. The avatar of the other person shows | passed | passed |
| The edits of the browser, of the device and of the other device come to all three, with the carets and the names | passed, see the second fault | passed, see the second fault |
| The app in the background: the browser shows no avatar and no caret. It types, and the app comes back | passed. The text, the avatar and the caret are there | passed |
| An outage: type on the device and in the browser | "Offline. Not saved yet". After the reconnect both texts are there one time, and the line is empty | passed |
| An edit that the server refuses | "Your changes are not saved" with **Save a copy** and **Open again** | passed |
| **Save a copy** opens the share sheet with `Shared.md`. Cancel it | passed. The notice stays, and the button works again | passed |
| **Open again** asks first, and then opens the text of the server. The user can type again | passed | passed |
| Leave the page: the notice of the shell, with **Save a copy** and **Dismiss** | passed. **Dismiss** asks first | the notice, the share sheet and the question passed. The last press of **Dismiss** did not run |
| What a screen reader gets | the accessibility events of the system: "Offline", "Offline. Not saved yet", "Not saved yet", "Your changes are not saved. The server did not accept your changes.", and the one of the shell | the app gives the last two texts to iOS. The simulator has no VoiceOver, so nobody heard them |

Faults, both corrected and proved on a device:

| Fault | Cause and correction | Proof |
|---|---|---|
| **Android: the first keys after a press on a text are lost.** With a keyboard that is open, or a hardware keyboard, a person can meet it | The hidden input had the focus and dropped each key until the page had the focus: 0.13 to 0.19 s, and about 1.7 s in the first edit after a start. In that edit, the load of the editor also kept JS busy before the hidden input got the focus. Now it gets the focus first, also with no other input, so the keyboard opens sooner. It keeps the keys, and the page puts them before the keys that it got itself (`early-keys.ts`) | Letters, spaces and Enter from 0.35 s after the press: complete in the first edit 2 of 2, in the next edit and from a text field 1 of 1 each. The on-screen keyboard, with a load that was held for 14 s: a word in work, Enter and Backspace, 1 of 1. After that run, `early-keys.ts` changed: an Enter is now the one of the editor (a new item in a list), and an edit of another person in the same moment does not send the keys to the start of the text. Proved again after the change, with an Enter in the text: the first edit and the next one 1 of 1 each, and iOS 1 of 1 with one line. While another person typed in the same paragraph: 3 of 3, and no letter of the two was lost. The places with a selected line, image or list item have unit tests only. The first letter can still be lost when the start is slow: 1 of 8 first edits, where the hidden input had the focus after 0.5 s. With keys that adb sends without a pause, an Enter can change places with the letter beside it. A plain text field of React Native does the same, so it does not come from the editor. When that edit comes between a key of the page and the early keys, the early keys go after that key |
| **The name above the caret of another person is cut** on the first line, on the web too | The view that scrolls, and the web view, cut what is above the text. Now a shared text has 22 px above its first line | seen on both and in the browser |

Limits that stay:

- A key that comes before the hidden input has the focus, 0.1 to 0.3 s after the press in a debug app, goes into the field that had the focus, or nowhere.
- Backspace before the page has the focus deletes only early keys, and not the text that was there before.
- The keyboard writes no capital at the start of these early keys, because it does not see the text of the page.
- A name near the right side of the text is cut there.
- On iOS, the software keyboard opens only with the focus of the page, and "hello quick fox" in the first edit was complete, 1 of 1. A hardware keyboard did not run.

## Open observations

- **Android showed "Sign in" after a force-stop**, one time, on 2026-12-31, on an emulator with a debug binary. `ferrobase dev` built the app again at that time, after changes of source files. The session was kept after 9 later restarts. The cause is not known.
