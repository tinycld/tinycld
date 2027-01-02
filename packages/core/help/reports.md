---
title: Reports
summary: Make a report from your data, run it, share it, and download it
tags: [reports, report builder, share report, publish, export pdf, csv, excel, filter, group, pivot, statement, formula, lookup, totals, sort, shortcuts]
order: 40
---

## Open your reports

To open your reports, use the link to them in an app, for example in its sidebar. The rail and **More** have no entry for reports.

The page has three tabs:

- **Mine**: reports that you own.
- **Shared with me**: reports of other persons that are shared with you or your group.
- **Published**: reports that are published to all members.

**Last run** shows when you last ran a report on this device.

A link in an app can show only the reports of that app. The page then says "Showing reports from" and the name of the app, in one list with no tabs. To see the tabs again, select **Show all reports**.

Some apps show their reports on their own screens. Open those reports from the app.

To open, rename, duplicate, share, publish or delete a report, use the menu at the end of its row. The menu shows only what you can do.

## Make a report

1. Select **New report** and choose what to report on.
2. Build the report in the panel. The report changes as you work.
3. Type a **Title** under **Details**.
4. Select **Save**.

To change a report that you own or edit, open it and select **Edit report**.

To make your own copy of a report that you can open, select **Save as…**.

On a phone, the panel covers the screen. Switch between **Design** and **Preview** to see your work.

If you close the panel with changes that are not saved, the app asks you first. If another person saved the report while you worked, **Save** asks you to choose: **Cancel**, **Save a copy** or **Overwrite**. **Overwrite** replaces only the parts that you changed.

## Choose columns

- To add a column, select **Add column**. A linked record, such as the team of a sale, opens in place.
- Where each row has many linked records, choose **Add as total** (a count or a sum on each row) or **Show as child rows**.
- To build a calculated column, select **Add formula**.
- In each column you can change the label, choose a total, and move the column up or down.
- To show another field of a linked record, use **Show as**.
- To group or sort by a column without showing it, turn on **Use only to group or sort (do not show)**.
- To show your own words in a cell with no value, such as "No team", type them in **Text for a cell with no value** (at most 40 characters).
- To show a parameter in a column heading, such as the **As of** day, turn on **Heading: from a parameter**.
- To label opened rows in another way, turn on **Label opened rows with a formula**.

## Filter the rows

- To add a condition, select **Add condition**.
- To nest conditions, select **Add group** and choose **All of**, **Any of** or **None of**.
- To keep rows that have, or do not have, linked records, use **Add related rows**.
- To let each reader set a value, turn on **Ask when the report runs**. The reader sets it from a chip above the report.

When the reader picks records from a list, you can also set how the list looks:

- **Group the list by** puts the records in groups, for example by region. The reader can then pick a whole group.
- **Whole group text** changes the words of that choice. Put `{group}` where the name of the group goes.
- **Order the groups by** sorts the groups by **Name (A–Z)**, **The field’s own order** or **A field**.
- **List numbers in the names by value** puts "A-2" before "A-10".

## Group and sort

- To group the rows, select **Add group level** and choose **Group by**. A level can have subtotals. A level over a date can group by day, month, quarter, year or fiscal year.
- To group by a linked record, first add the link as a column, such as **Team (record)**. To name the group rows in another way, change **Label**.
- To list records that have no rows, turn on **Show every …, even with no rows**.
- To open the groups when the report opens, turn on **Open when the report opens**.
- To show only some groups, add a condition under **Show only groups where…**.
- To show a small group as its rows alone, use **Show a group's rows in its place where…**.
- To mute some group rows, use **Show a group in muted text where…**.
- To start each open group with a row, such as "Beginning balance", turn on **Start each group with a row**.
- To hide a group when all its rows are hidden, turn on **Hide a group when every row in it is hidden**.
- To put rows with no value directly under the group above, use **Rows with no …**.
- To sort, select **Add sort** and pick a field, or pick **Formula…**. To put "A-2" before "A-10", use the formula **Natural order key (A-2 before A-10)**.
- To sort by number order when a reader selects a heading, turn on **Sort numbers in the text by value (A-2 before A-10)** for that column.

## Choose what the totals show

- **Recompute from all rows** (the default) totals each row that the filter keeps.
- To total only what the report shows, set **Total** of the column to **Add the rows shown**. The levels above the lowest group level and the **Total** row then add the rows that you see.
- To show something else on group and total rows, set **On group and total rows show** to **A formula**.
- **Totals** is **On every row** by default. To show a total only up to a group level, set **Totals** to **Up to** and the level. The rows above that level leave the cell empty.
- To show a value of the group only on the group row, set **On opened rows** to **Leave blank**.

Amounts in different currencies are never added together. The report shows a note.

## Make a pivot

A pivot spreads a total across one column for each value, such as one column for each month or each team.

1. Open **Pivot** and turn on **Pivot by a field**.
2. Choose the field. For a date, choose day, month, quarter, year or fiscal year.
3. Choose what the **Cells show**.

To show each month of a period, also a month with no rows, choose **Show every month of …** under **Columns**. To show the total after the pivot columns, turn on **Total after the pivot columns**. **At most this many columns** limits the width, and the report tells you how many it left out.

A group row and a pivot column of a date are named in words: "Jan 2026" for a month, "Q1 2026" for a quarter, "2026" for a year and "FY 2026" for a fiscal year. A month with no rows shows 0 in a sum. When the period is **All dates**, the report shows only the months that have rows.

A pivot report has no opened rows, and you cannot sort it from a heading.

## Make a statement

A statement has fixed sections and rows that are computed from them.

1. Add a group level.
2. Open **Layout**. Select **Add section**. Under **Shows the group**, give the value of the first group level that the section shows.
3. To add a row such as "Income less expenses", select **Add computed row**.

To put a computed row inside a section, use **Add a row to this section**. A computed row can have its own formula in a column, under **This column: …**.

To show each row as a percent of a section, add a formula column and choose **Percent of a section's total**. Then choose the column to divide and the section to divide by. The total of that section shows 100%. When the total of the section is 0 or empty, the column is empty.

## Write formulas and lookups

You build a formula from parts that you pick from menus. You do not type it. The parts include numbers, text, columns, fields, asked values, arithmetic, totals, running values, percents, comparisons, **If**, **First match**, text parts, date parts and **Look up**.

**Percent of total** and **Percent of group** show each row as a percent of the total or of its group. A percent that is the whole formula of a column has the decimal places that you choose, on the screen and in an Excel file. A CSV file has the plain number.

A formula can use the start or the end of a period that the report asks for. When the period is **All dates**, these have no value.

To read a value from another kind of record:

1. Add a formula column and pick **Look up**.
2. Choose the source, a condition under **Where**, and the value.
3. Choose which match to use: **Smallest**, **Largest**, **Add up** or **Count**.

To compare with a field of the row of the report, pick **This row's field**. It has no value on group and total rows. A lookup reads only records that you can see.

A formula, with the columns that it reads, has at most 32 levels and 1,000 parts. It reads a chain of at most 32 columns.

Whole numbers and amounts are exact. The largest result that a report can show is about 9 quadrillion (9 with 15 zeros), which is 90 trillion in an amount with cents. Above that, the report shows "An amount in the report is too large to total."

- A step inside a formula can be about 1,000 times larger. When you add or multiply more than four values, the report does this in groups of four. It also stops when only one group is too large and the full result is not.
- When one of the values has decimals and the result is not an amount, a very large result does not stop the report. It then shows about 15 correct digits.

## Arrange the columns

A report never scrolls sideways. Long text gets narrower first and ends in "…". When the columns do not fit on one line, each row wraps.

To change how a column fits, open it in **Columns** and set **Narrowest**, **Long text**, **Long words** or **Extra room**.

To choose where each column goes on a narrow screen, open **Arrange**, pick **Phone**, **Tablet** or **Desktop**, and turn on **Arrange columns for this width**.

## Read a report

- To change the period or a filter, use the chips above the report. **All dates** also shows rows with no date. **This calendar year** and **Last calendar year** are January 1 to December 31, also when your fiscal year starts in another month.
- When a period has no rows, the report can offer **Show this fiscal year** or **Show this calendar year**.
- To add a filter, select **Add filter**.
- To open or close a group, select its row. **Expand all** and **Collapse all** do all groups.
- To sort, select a column heading: low to high, high to low, then the order of the report. When rows wrap, use the **Sort** chip. A column of running values or percents has no sort. If a link sorts by a column that the report does not have now, select **Clear sort**.
- To change how numbers look and which columns show, select **Customize**. It never changes the figures.
- To send your choices to another person who can open the report, select **Copy link**.

On a phone, the title, the chips and the notes scroll away with the rows. Scroll to the top to use them. A long report loads more rows as you scroll. **End of report** marks the end. If more rows do not load, select **Retry**.

## See new changes

An open report shows new changes by itself. It also runs again when you return to the app or to the browser tab.

Some reports show **This report does not update by itself. Press Refresh to see new changes.** Select **Refresh**, or press R.

## Dates with a time

The report shows a date and time in your time zone. The line under the title names the zone, for example **Times in Central Time**. A period or a filter day also starts and ends at your midnight. A group or pivot by day, month or year uses the UTC date. A date and time in a line under the period is in UTC, and says so.

## Open the rows behind a figure or a row

In some reports, you can select a figure to open the report that lists its rows. In some reports, you can select a row to open its record.

On a window 1360 pixels wide or wider, the report or the record can open in a panel at the right. Press Esc to close it. To open it as its own screen, select **Open as full report** or **Open as full screen**. On a narrower window and on a phone, it opens as its own screen. In a browser, you can ⌘-click a figure to open it in a new tab.

## Download a report

1. Open a saved report.
2. Select **Export**.
3. Choose **Download PDF**, **Download Excel** or **Download CSV**.

On a phone or a narrow window, the choices are under **More actions** (⋯). In the phone and tablet app, the share sheet opens with the file. You cannot download a report while you are offline.

A PDF is for paper. It shows the report as you see it, and a group that is closed stays closed. Each page has the headings and the page number. A wide report has pages on their side, and the columns that do not fit come on more pages. The paper size is US Letter.

An Excel or CSV file has each row with each group open. A money column with more than one currency gets a column with the currency of each row. Open a CSV file with the comma as the only separator: a program that also splits at `;` can read a part of a text as a formula.

Each file has your sort order, no column that you hid, and only the rows that you can see. **Settings → Audit log** records each download.

## Email a report

1. Open a saved report.
2. Select **Export**, then **Email report…**.
3. Type the addresses in **To** and **Cc**. Change the subject and the message, and choose the format of the file.
4. Select **Send**, or press ⌘↵.

The file is the one that a download gives you: only the rows that you can see, at the time you send it. The mail comes from the mail address of the server, with your name, and replies go to you. Each person who gets it can read the whole file, also a person with no account.

If the mail server refuses some of the addresses, a message names them. The other addresses get the mail.

**Email report…** is not available when the server has no email set up. **Settings → Audit log** records each email with its addresses.

## Share and publish

A share gives the design of a report, not data. Each person sees only the data that they can access.

To share a report that you own or edit:

1. Select **Share**.
2. Type a name in **Add people by name** and choose the person. Choose **Viewer** (can open it and save a copy) or **Editor** (can also change and share it).
3. To share with a group, select **Add group**. See [Groups](help://core:groups).

A person can open a report only if they have access to the app that its data comes from. A guest has no access to an app until an owner or an admin gives it.

A guest can get a share. A guest cannot be in a group, cannot add a group to a report, and does not see published reports.

To publish a report to all members, you must be an owner or an admin of the organization, and you must own or edit the report. Turn on **Publish to everyone**. To stop, turn it off or select **Unpublish**.

Its owner and its editors can change a published report. Each owner and admin of the organization can also change, unpublish and delete it.

To delete a report, select **Delete** in its menu. All persons who had it lose it.

Some reports come with an app. You cannot delete such a report while it can run. An owner or an admin of the organization can unpublish it. An update of the app can replace changes to it. To keep your changes, use **Save as…**.

## When a person is removed

- If the admin chooses a new owner, all reports of the removed person go to that owner.
- With no new owner, the published reports go to an owner or an admin of the organization. The other reports are drafts. A shared draft stays with the removed account, and persons with a share can still open it. When its last share goes, the draft is deleted. If somebody published it, it stays until it is unpublished. **A draft that is not shared is deleted.**
- The shares of the removed person are deleted.

## When a report cannot run

- **Broken** means that the report uses something that is not there now, for example after an app was removed. Open the report to see what is missing. If only a part is missing, the owner or an editor can fix it with **Edit report**.
- **This kind of report is not installed** means that you cannot fix it until the app is installed again.
- **You no longer have access to this report** means that the share is gone.
- **This report is too large to run**: choose a shorter period, or use fewer rows, columns or formulas.
- **This report took too long to run**, or **The report reads too many rows**: add a filter or choose a shorter period.

## Limits

| Item | Limit |
|---|---|
| Columns | 100 |
| Group levels | 6 |
| Sort keys | 10 |
| Asked values | 20 |
| Items in a statement layout | 200 |
| Links that one field path follows | 4 |
| Title | 200 characters |
| Description | 2,000 characters |
| Size of a definition | 128 KiB, and 10,000 names and values |
| Shares of one report | 200 |
| Rows in a CSV file | No limit |
| Rows in an Excel file | 1,000,000, the size of an Excel sheet |
| Rows in a PDF | 10,000, and fewer with more than 4 columns or with long texts |
| Time until a file starts to come | 60 seconds |
| Time until a file is complete | 2 minutes |
| Addresses of one report email, To and Cc | 10 |
| Report emails of one person | 20 in one hour |
| Attached file | 10 MB, and less when the server takes less |

A very large export needs a connection that can get the whole file in 2 minutes.

A statement with computed rows that read many earlier rows can show "the layout's computed rows are too large; reference fewer earlier rows". One with too many columns can show "the computed rows of the layout have too many cells; use fewer rows or columns".

## Keyboard shortcuts

| Where | Key | Action |
|---|---|---|
| Reports page | N | New report |
| A report with **Refresh** | R | Run the report again |
| Builder | ⌘S | Save |
| Builder, on a saved report | ⇧⌘S | Save as |
| Builder | C | Add column |
| Builder | F | Add formula |
| Builder | W | Add condition |
| Builder | P | Add a group of conditions |
| Builder | L | Add group level |
| Builder | S | Add section |
| Builder | M | Add computed row |

A single letter works when you do not type in a field and no list is open. A letter of the builder works when its section is open.
