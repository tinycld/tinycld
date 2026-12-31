---
title: Set up AI classification
summary: Turn on AI labels with a key of OpenRouter, set a budget for each month, and see what is sent.
tags: [ai, classification, admin, openrouter]
order: 60
---

With AI classification, an app asks an AI model to choose a label for an item, such as a mail. The model is at OpenRouter, an outside service. **Each request costs money.** An owner or an admin sets it up in **Settings → AI classification**.

## Turn it on

1. Make a key at OpenRouter. Also set a spending limit for the key there.
2. Open **Settings → AI classification**. An owner writes the key in **New Key** and selects **Save**. The app can ask for your password. The app never shows the key, and no user can read it.
3. Select **Verify connection**. This makes one small request, which costs money too.

With no key, classification is off for everyone. To change the key, write the new one and select **Save**. To remove it, select **Remove**.

The person who runs the server can also set the key, with this command on the server:

```
ferrobase config secret set pkg.core.classifierApiKey --value-stdin
```

When the configuration of the server sets the key, the app cannot change it.

## Set the budget

Set **Budget for a month (USD)**. Before each request, the server adds the estimated cost to the spend of the month. If the sum is above the budget, it does not send the request. The items then get no label until the next month, or until you save a larger budget. A month starts at 00:00 UTC on its first day. With a budget of 0, no item gets a label.

**Verify connection** also works when the budget is used, and its cost counts.

One person gets at most 200 labels from the model in an hour, and 1,000 in a day. So one person cannot use the full budget. Items above the limit get no label.

## Set the confidence

The model says how sure it is of its label, from 0 to 1.

- **Send the full text below this confidence** (0.7 at first): the first request has only details of the item. When the model is less sure than this, the server sends the text of the item in a second request. A higher number costs more and sends more texts.
- **Act automatically from this confidence** (0.9 at first): an app acts by itself, for example it archives a mail, only when the model is at least this sure.

## How long results stay

The server keeps each classification result for 90 days, then deletes it. A result has details such as the label name and how sure the model was. An app can then not show these details for an old item. The labels on your items stay.

## When classification is paused

Classification is paused when OpenRouter refuses the key, when the account has no credits, or when the key may not use the model. The page says which one it is. Correct the problem, then select **Verify connection**. Only a check that works ends the pause.

## What is sent to OpenRouter

- The names of the labels, and the text that says when to use each one.
- Details of the item, such as the sender, the recipients, the subject and a short part of the text.
- The text of the item, when the first answer is not sure enough.

Attachments are not sent. Read the privacy policy of OpenRouter before you use this for private data.
