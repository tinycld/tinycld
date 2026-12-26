---
title: When the app has a new version
summary: How the mobile app gets a new version from your server, and what its notices mean
tags: [update, version, restart, mobile, phone]
order: 61
---

The mobile app gets its new versions from your server. It looks for one when you start it, when you change to another server, and from time to time when you come back to it. You do not have to do anything for this.

A new version that arrives while the app starts opens at once. One that arrives later waits, and a notice at the top of the app tells you. When the server itself changes to a new version while you use the app, the app starts again at once with that version. Text that you typed in a form and did not save is then lost. Text in the text editor comes back: see [Write in the text editor](help://core:text-editor).

- **A new version is ready.** Save your work, then select **Restart**. The app also takes the new version the next time that you start it. If the notice also says that the app cannot load or save your data, copy the text that you need before you restart.
- **This update failed on this device.** The app continues with the version that worked before. Wait until your server has a version that works. The administrator of your server can help. Leave the app and open it again to check.
- **This version of the app does not fit this server.** Get the newest version of the app from the store. If you have it already, the server needs an upgrade: tell its administrator.
- **The server has another version of the app.** The app looks for that version now. Wait a moment.
- **The app did not get the version that the server needs.** Check your connection, then select **Try again**. The app also tries again by itself while it is open.
- **The server does not accept this app at the moment.** The app tries again by itself. To try at once, select **Try again**. If the notice stays, tell the administrator of your server.

Some of these notices also say that the app cannot load or save your data. Your lists can then be empty, but your data is safe on the server. When a notice has a cross, the app works, and you can close the notice.

To see the version that runs, open **Settings**, then **About**. The row **Version** has the version of the app that runs now. The letters and digits after it name the exact state of its source code: give them when you report an issue. On a phone, the row **Bundle** has the name of the version that runs on the phone.

In a browser, the page loads again by itself when the server has a new version.
