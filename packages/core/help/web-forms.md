---
title: Web forms
summary: Put a contact or job form on a website and read what visitors send
tags: [forms, "web forms", embed, website, spam]
order: 46
---

A **web form** is a form that people fill on a website, without an account. The owner and the admins make it in **Settings**, **Forms**, **Web form**, publish it and paste its embed code into the website.

## To build a web form

1. Open **Settings**, **Forms**, **Web form**.
2. Select **New form** (n), then type its name.
3. Add the fields. See [Forms and record types](help://core:forms).
4. Select **Save** (⌘S).

A web form can use text, long text, number, date, toggle, choice list, checklist, file, table and calculated fields.

For a file field, you can set:

- **Allow several files**.
- **Accepted types**, with commas, for example `image/*, application/pdf`.
- **Largest file (MB)**. When it is empty, the limit is 10 MB. **Largest upload for each submission** on the **Publish** tab can make the limit lower.

## To publish a web form

1. Open the form in **Settings**, **Forms**, **Web form**. Save it.
2. Open the **Publish** tab.
3. Turn on **Accept submissions**.
4. In **Websites that may show this form**, type the address of each website with its scheme, for example `https://example.com`. Other sites only. Separate them with spaces. When the list is empty, any website can show the form. The server does not accept a website on the same site as `{{server-host}}`. When this server uses `https`, it also does not accept an `http` address.
5. Write the **Message after sending**. It can use Markdown, for a heading, bold text or a link. Only a link with an `http`, `https` or `mailto` address works there, and it opens in a new tab. A picture from another website shows as its text.
6. Select **Save**, then **Copy embed code**.
7. Paste the code into the HTML of the website, where the form must show.

The code loads the form from `https://{{server-host}}`. The form sizes itself to its content.

A web developer can listen for the `tinycld:form-submitted` event of the iframe, for example to show a thank-you page:

    iframe.addEventListener('tinycld:form-submitted', event => { /* event.detail.form */ })

## What a visitor sees

A form with more than one page shows one page at a time. While a file uploads, the page shows its progress. A required field that is empty shows an error, and nothing is sent. If the answer of the server is lost, the visitor can select **Send** again: the form is not stored two times.

## Destinations of a web form

A **destination** says what happens with each submission of one form, for example a notification or an email. It is a rule of the organization that starts with **A web form is sent**.

1. Open the **Publish** tab of the form.
2. Below **Destinations**, select **Add destination**. The rule builder opens with this form.
3. If it is necessary, add conditions on the answers. Add one or more actions. Write `{{fields.name}}` to put an answer into a text. The name after `fields.` is the key of the field.
4. Select **Save**.

The switch beside a destination turns it off. The menu changes it, shows its run history or deletes it. A destination shows also in **Settings**, **Rules**, **Organization**. At present, at most 20 destinations of one form can be on. To turn on one more, turn one off.

An email to an address that a visitor typed needs **Ask the browser to prove it is not a bot**. When the builder refuses such a destination, select **Turn on the proof for this form** there. This check reads only the rules of the form, and only actions of installed packages. It does not see a chain: when a destination writes a record, and another rule sends email to a value of that record, turn the proof on yourself. Do the same before you install again a package that a destination uses.

The owner and the admins get a notification when a destination fails, or when a limit for one hour stops it. A skipped action sends none, for example an email to a wrong address that a visitor typed. Each destination sends at most one notification a day, also when a later failure has another cause: look at the **Submissions** tab.

## To read the submissions of a web form

The owner and the admins can read what visitors sent.

1. Open the form in **Settings**, **Forms**, **Web form**.
2. Open the **Submissions** tab. The newest submission is first. A new one shows with no reload, and **Show more** loads older ones.
3. Select a submission to read its answers. An answer to a field that you removed shows below **Removed fields**.
4. To get a file, select **Download** beside it. The browser saves the file. The phone app opens the share sheet.
5. To remove a submission and its files, select **Delete**, then confirm. Records that a rule already made from it stay.

When the form has destinations, the list shows how many got each submission, for example **1 of 2 delivered**. A destination whose conditions did not match does not count. Select the submission to see what each destination did. An action that the server did not do is not delivered, and the submission shows the reason, for example an email over the limit for one hour, or a record that exists already. **Retry** runs a destination that failed again. A submission with more than about 300,000 characters of text is too large for a destination: it is not delivered. A destination that is off shows **Off** and has no **Retry**. A destination also has no **Retry** when it did not run for the submission, for example because you made it later.

If another admin saves the **Publish** tab while you edit it, your changes stay. A message under a setting names the value that the other admin saved.

## How long submissions are kept

**Keep submissions for (days)** on the **Publish** tab sets when old submissions and their files are deleted. The default is 90 days. The server deletes them each night. If some are still there some hours after that delete started, or the server cannot check them, the owner and the admins get one notification with a link to the form. The server tries again each night.

**Largest upload for each submission (MB)** limits the files of one submission together. One submission can hold at most 100 files.

The files of visitors count in the storage limit of the organization. When it is full, a visitor can send a submission with no file, but not one with files, until you delete some.

## Spam protection of a web form

Each web form has a hidden trap field and a minimum time to fill it. It also has limits:

- One network can send 5 submissions in 10 minutes to one form, and upload 200 files or 200 MB in an hour. It can upload 4 files at one time, on all forms together. People behind one network address, such as an office, share these limits.
- One form takes 200 submissions, 400 files or 2 GB of files in an hour, from all visitors together.
- A submission that the form refuses is not one of these. A higher limit stops many refused tries.

A visitor over a limit reads when to try again, and the answers stay in the form. For more protection, turn on **Ask the browser to prove it is not a bot**. The browser of the visitor then does about one second of work before it sends. The visitor sees no puzzle. This needs the server on https.

## To turn a web form off or change its link

- Turn off **Accept submissions**, or archive the form, to stop new submissions. The website then shows "This form is not available."
- **Regenerate link** makes a new embed code. The old code stops working, so paste the new code on each website.
