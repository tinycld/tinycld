---
title: Error reports
summary: Send the errors of the app to your own Sentry project
tags: [errors, sentry, dsn, reports, operator]
order: 53
---

The app can send its errors to a [Sentry](https://sentry.io) project of yours. Only an owner can set this up. With no DSN, the app sends no error reports.

Before a report goes out, the app removes passwords, tokens and email addresses that it finds. In the address of a page, it keeps the names after `?` and removes their values, such as the words of a search.

## To turn error reports on

1. In Sentry, open your project and copy its **DSN**.
2. Ask the person who manages the server to permit the address of the DSN in `connect-src` of the setting `http.csp`. The app cannot set it. Without it, the browser does not send the reports.
3. Open **Settings → Error reports**.
4. In **Sentry DSN**, paste the DSN.
5. In **Environment**, you can write a name for this server, such as `staging`. With no value, the name is `production`.
6. Select **Save**. The app can ask for your password.
7. Restart the server.

Each visitor of the server can read the DSN, also a person who is not signed in.

## To turn error reports off

Make **Sentry DSN** empty, select **Save**, then restart the server.

## When the settings cannot be changed

The configuration of the server can set these values. Then the page shows them, and you change them there.
