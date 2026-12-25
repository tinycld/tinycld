---
title: Forms and record types
summary: How an owner or admin builds the fields, pages and rules of a form
tags: [forms, fields, rules, types]
order: 45
---

A **form** decides which fields a record shows, in what order, on which page, and which rules apply. A record type is a form. Forms belong to the organization, so every member sees the same types.

## To manage forms

An owner or admin opens **Settings**, then **Forms**. When there is one kind of record, its list opens at once. If not, first select the kind.

- To make a form, select **New form** (n), then type its name.
- To change the order, drag a form by its handle.
- To rename, duplicate, make default, archive or delete a form, use the menu of its row.

You cannot delete or archive the default form. You also cannot delete a form that records use: archive it.

## To edit a form

The editor shows the form as users see it.

1. To add a field, select **Add field** (a) at the end of a page. Type its label and select its kind.
2. Select a field to change it in the panel: its label, width (Full, Half, Third, Quarter or Fit), width **On narrow screens**, requirement and default.
3. To move a field, drag it by its handle, also to another page. On a phone or a tablet, hold the handle for a moment first. You can also use **Page**, **Move up** and **Move down** in its panel.
4. Select **Add page** to add a page. You can delete a page only when it is empty.
5. Select **Save** (⌘S). The list above the form names each problem by its field or rule.

A text or a long text with no maximum length can have at most 10,000 characters. The custom fields of one record can have at most 3,000 values and 128 KB together. In a table, each row counts as two values and each cell as one, so a table of 4 columns can have about 500 rows.

A record keeps the values of fields that its form does not have now: of an earlier form of the record, or of a field that you removed. These values count too. When they take the most, the message names the field. To make such a value smaller, give the record a form that has the field, change the value there, and then go back to the other form.

A form can be at most 32 KB. This is enough for about 200 fields. When a form is larger, **Save** names the field or the rules that take the most. Make them smaller, or make a second form. A large form that you saved before stays usable, but you can save a change to its fields only when it is within the limit.

If someone else saves the form while you edit it, the editor keeps your changes and says so. **Reload** drops your changes and shows their version.

If you leave the editor with changes that you did not save, it asks first. In a browser, it asks for a link, for Back and Forward, and when you reload or close the tab. In the phone app, it asks for Back and for the swipe. It does not ask when you sign out: the changes are lost.

In the phone app, **More**, then **Settings** also asks nothing, because it keeps your changes. Swipe back to return to the editor. **More**, then **Add server** asks nothing and loses your changes.

## Fields

A form has the **built-in fields** of its record and the **custom fields** that you add. You can rename, move, hide or give a default to a built-in field, but you cannot delete it. You cannot hide a field that the record requires or locks.

A custom field can be text, long text, a number, a date, a toggle, a choice list, a checklist, a file, a **table** or a **calculated value**. The feature of a record can offer more kinds or fewer.

A file that you add to a record that exists, or remove from it, is saved at once, also when you do not select **Save**. A file that you choose for a new record is saved with the record. You cannot remove the last file of a required field: add the new one first, or for a field with one file, choose a new one.

On a narrow screen a quarter becomes a half, halves and thirds become full width, and a fit field keeps the width of its content. A field can have its own width for narrow screens.

The key of a field is set when you make it and never changes, so a new label keeps the stored values. When you delete a custom field, its stored values stay hidden. The editor also removes each rule, default or requirement that named it, and says what it removed.

A field with **Hidden** on is not shown until a rule shows it. A web form sends its default, or the value that a rule sets. A choice list sends nothing while a rule takes that value out of its options. A hidden value is not secret: a visitor with technical knowledge can read it and change it. A field that a rule hides sends nothing, and the rules and formulas of the web form read it as empty. When the field shows again, its value comes back.

## Table columns

To add a table or a calculated value, select **Add field**, then **Table** or **Calculated value** under **Tables and totals**. A new table has one text column, Item. A new calculated value starts at 0.

Select a table to see **Columns** in its panel:

- To add a column, select **Add column**, its kind (Text, Number, Toggle, Date, Choice list or Calculated), then type its name. Formulas use this name, and you cannot change the kind later.
- To change a column, select its name.
- To move or remove a column, use the arrow buttons or the remove button. A table always keeps one column.

## Formulas

A calculated value and a Calculated column have a **Formula**. You do not type a formula. You build it from parts:

1. Select the part menu, then the kind of part: **Number**, **Field** (**Column** in the formula of a column), **Add**, **Subtract**, **Multiply**, **Divide**, **Round**, **Smallest of**, **Largest of**, **Sum of a column** or **Number of rows**.
2. Type the number, or select the field, column or table.
3. Add, Multiply, Smallest of and Largest of hold two or more parts. Select **Add part** to add one. Subtract and Divide hold two parts. Round holds one part and a number of places.

The line below **Formula** shows the formula as text, for example "= Qty × Price". **Decimal places** sets how the result is rounded. A formula can read numbers, toggles (on is 1) and other calculated values. The formula of a column can read only the other columns of the same row. Only a calculated value can add up a column or count rows.

If two formulas read each other, or a formula reads a field or column that you removed, you cannot save until you change the formula.

## Pages and rules

When a record is made, the pages show one at a time, with Next and Back.

The **Rules** tab lists the rules of the form. A rule has conditions ("when all of" or "when any of") and actions. It can show or hide a field or a page, make a field required, change the options of a choice list, or set a value. Rules run in order. A rule sets a value only when you change the record in the form yourself, not when you open it and not when another person changes it. The value that it sets can start another rule, and each rule sets its value one time for each change. A hidden field is never required. Write a date as YYYY-MM-DD.

A field can start with a fixed value. A date can also start at today or a number of days from today.

## Preview

**Preview** shows the draft with its rules at work. For a web form, it shows what a visitor gets. Select Phone to see how the columns stack on a small screen.

## To publish a web form

A **web form** is a form that people fill on a website, without an account. A web form can use text, long text, number, date, toggle, choice list, checklist, file, table and calculated fields. For a file field, you can set **Largest file (MB)**.

1. Open the form in **Settings**, **Forms**, **Web form**. Save it.
2. Open the **Publish** tab.
3. Turn on **Accept submissions**.
4. In **Websites that may show this form**, type the address of each website with its scheme, for example `https://example.com`. Other sites only. Separate them with spaces. When the list is empty, any website can show the form.
5. Write the **Message after sending**. It can use Markdown, for a heading, bold text or a link. Only a link with an `http`, `https` or `mailto` address works there, and it opens in a new tab. A picture from another website shows as its text.
6. Select **Save**, then **Copy embed code**.
7. Paste the code into the HTML of the website, where the form must show.

The code loads the form from `https://{{server-host}}`. The form sizes itself to its content.

A web developer can listen for the `tinycld:form-submitted` event of the iframe, for example to show a thank-you page:

    iframe.addEventListener('tinycld:form-submitted', event => { /* event.detail.form */ })

**Keep submissions for (days)** sets when old submissions and their files are deleted. The default is 90 days. The server deletes them each night. If some are still there some hours after that delete started, or the server cannot check them, the owner and the admins get one notification with a link to the form. The server tries again each night. **Largest upload for each submission (MB)** limits the files of one submission together. One submission can hold at most 100 files.

## To read the submissions of a web form

The owner and the admins can read what visitors sent.

1. Open the form in **Settings**, **Forms**, **Web form**.
2. Open the **Submissions** tab. The newest submission is first. A new one shows with no reload, and **Show more** loads older ones.
3. Select a submission to read its answers. An answer to a field that you removed shows below **Removed fields**.
4. To get a file, select **Download** beside it. The browser saves the file. The phone app opens the share sheet.
5. To remove a submission and its files, select **Delete**, then confirm. Records that a rule already made from it stay.

A submission stays for the number of days in **Keep submissions for (days)** on the **Publish** tab. Then the server deletes it with its files.

## Spam protection of a web form

Each web form has a hidden trap field and a minimum time to fill it. It also has limits:

- One network can send 5 times in 10 minutes to one form, and upload 200 files or 200 MB in an hour. People behind one network address, such as an office, share these limits.
- One form takes 200 submissions, 400 files or 2 GB of files in an hour, from all visitors together.

A visitor over a limit reads when to try again, and the answers stay in the form. For more protection, turn on **Ask the browser to prove it is not a bot**. The browser of the visitor then does about one second of work before it sends. The visitor sees no puzzle. This needs the server on https.

## To turn a web form off or change its link

- Turn off **Accept submissions** to stop new submissions. The website then shows "This form is not available."
- **Regenerate link** makes a new embed code. The old code stops working, so paste the new code on each website.

## To fill a table

Select **Add row** below a table. Each row has a menu (⋮) with **Insert line above**, **Insert line below**, **Move up**, **Move down**, **Duplicate** and **Remove**. A star after a column name shows a required column. A calculated cell changes while you type. On a phone, each row shows as a card.

Some tables have keys that act on the row that has the focus:

| Keys | Action |
|---|---|
| ⌘⌥↑ | Move the row up |
| ⌘⌥↓ | Move the row down |
| ⌘⌥D | Duplicate the row |
| ⌘⌥⌫ | Remove the row |
| ⌥M | Open the menu of the row |

Press ⇧? to see the keys of the screen.

## When two people edit the same record

The changes of the other person come into your form while you type. Your own changes stay.

- If you both changed the same field or cell, a message under it names the other value. A save writes your value. To keep the other value, type it.
- If the other person removed a line that you changed, the line stays with a message. A save adds it again. To accept the removal, remove the line.
- If you removed a line that the other person changed, it stays removed, and a message below the table says so.

The **Publish** tab of a web form does the same: a message under a setting names the value that the other person saved.

A rule can hide a table while a cell in it has a wrong value. The changes of the table are then not saved, and a message says so. To correct the cell, change the record so that the table shows again.
