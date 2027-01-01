---
title: Installing packages
summary: How the operator of the server adds an app, and what the other people then see
tags: [packages, apps, install, uninstall, operator, "command line"]
order: 50
---

Each app is a **package**. The operator installs it with a command on the machine of the server. There is no button for it in the app.

## Before you install a package

The code of a package runs on your server and can read your data. Install only a package from a person or a company that you trust.

## To install a package

On the machine of the server, in the directory of TinyCld, run:

```sh
ferrobase package install <package> --data <data directory>
```

`<package>` is the path of a directory, such as `/srv/shop`, or a name from npm, such as `@acme/shop`. For a name from npm with no `@`, write `npm:shop`.

- To see what the command would do, add `--dry-run`. It then changes nothing.
- If the package asks for a special right, such as access to the internet, the command stops and names it. To give the right, add `--grant <name>:<right>`, for example `--grant shop:fetch`. `<name>` is the short name of the package, which the command shows when it stops. It is not the path or the name from npm.
- The server can run during the command. If it does not run, the app shows after the next start.
- A server that you start with `--prebuilt` refuses the command.
- The app loads again for each person who uses it, and text that is not saved is lost. Tell them first.

To see the installed packages with their short names, run `ferrobase package list --data <data directory>`.

## To update a package

On the machine of the server, run `ferrobase package upgrade <name> --data <data directory>`. An owner can also let the server update the packages from npm by itself: see [Automatic updates](help://core:automatic-updates).

The server and the apps that come with it cannot be updated from the app. The operator installs a new version of them on the machine of the server.

## What the other people see

The app loads again by itself with the new version. The new app is then in the bar at the left, or in the bar at the bottom of a phone. Its settings and its help are there too. For the mobile app, see [When the app has a new version](help://core:app-updates).

An owner, an admin and a member can use a new app at once. A guest cannot. To change this for one person, see [Members and roles](help://core:organizations).

To see the installed packages and their versions, open **Settings**, then **About**.

## To see the apps and their history

An owner opens **Settings → Installed apps**. For each package the page shows its version, where it is from and its permissions. **History** shows each operation on the packages, the newest first: what it did, when, and how it ended. **Show older** gets the next ones. You cannot change anything on this page.

## An app with terms

Some apps come with terms. Such an app stays closed for each person until an owner agrees to them. An owner does this in **Settings**, then **App terms**: see [App terms](help://core:package-terms).

## To take an app away

- To turn an app off and keep its data, hide it. An owner does this in the app: see [Hiding apps](help://core:hiding-apps).
- To remove an app **and all its data**, run `ferrobase package uninstall <name> --data <data directory>`. `<name>` is the short name that `ferrobase package list` shows. The command makes a backup first. It can refuse, for example when another package needs this one, and then it tells you why.
