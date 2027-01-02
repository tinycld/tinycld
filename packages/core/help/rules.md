---
title: Automation rules
summary: Automate repetitive steps when things happen
tags: [rules, automation, workflow]
order: 40
---

## What a rule does

A rule waits for something that happens, and then does work for you. Each rule has three parts:

- **When:** the trigger that starts the rule. For example, a person joins, or a schedule comes to its time.
- **If** (optional): the conditions that the item must match.
- **Then:** the actions, such as a notification, an email or a label.

## Make a rule

1. Open **Settings → Rules**.
2. Choose **New rule**, and type a name.
3. In **When**, pick a trigger. Some triggers need more: a form, or a schedule.
4. In **If**, pick a field, an operator and a value. Leave it empty to match each item.
5. In **Then**, choose **add action**, and fill in what the action needs.
6. Choose **Save**, or press ⌘S.

If you pick another trigger, the conditions and the actions go away, because they belong to the fields of the trigger. After the first save, you cannot change the trigger. Make a new rule.

**If the server does not answer,** the rule may or may not be saved. Your text stays, so choose **Save** again. You get one rule, with your newest text. You cannot change whose rule it is any more: cancel, and look in the list first.

**A new rule works for what comes after it.** It does not run for what happened before you made it or turned it on. A new trigger, or another form in its trigger, starts the rule again: what waits then gets no run.

**Match all or any.** With **all**, each condition must match. With **any**, one is enough. **Add OR group** makes a second set of conditions.

**Fields in a text.** The `{ }` button in a text of an action puts a field there, such as `{{ name }}`. When the rule runs, the value of the item takes its place.

**A schedule is in UTC,** not in your local time.

**A record in a condition or an action,** such as a label or a person: open the list, type the start of a word of its name, and choose it. The end or the middle of a word can find nothing. When the list says **Type more to get fewer**, type more of the name. A second line below a name, such as the folder of a folder, tells records with one name apart. A record that you cannot choose is gray, and its second line says why. Where an app has no list for its records, you type the id of the record. You can only save a record that you can see. **Unknown record** means that the record is gone, that you cannot see it, or that you cannot use its app now. The rule keeps it: choose another one, or leave it.

**How large a rule can be.** A rule has at most:

- 100 actions.
- 1,500 values in its trigger, conditions and actions together. Each action counts as 4 values, and each input of it as one more. Each condition also counts as 4. Each setting of the trigger, such as its schedule or its form, counts as one.
- 65,536 characters in all its texts together. This includes the short names that the app stores with each value.

When a rule is over a limit, a message shows the limit and what your rule has. Then remove what you do not need, or make a second rule.

**The order of the rules.** The rules run from the top to the bottom. To move a rule, drag it, or use its arrows. With **Stop processing further rules**, the rules below do not run for an item that this rule matches. For one item, the actions of a rule are done before the actions of the next rule start. So one slow action also delays the rules that come after it for this item.

## What you can always use

Each app that is installed can add triggers and actions. While an app is turned off, or you do not have access to it, or its [terms](help://core:package-terms) are not accepted, you cannot pick its triggers and actions for a rule. This does not stop the rules that use them already, with one exception: while you have no access to an app, your personal rules with its triggers do not run, and their history says why. The list says so at each of these rules, and you can still change them. These triggers and actions are always there:

- **I'm mentioned in a comment:** starts when a comment [mentions](help://core:comments-and-mentions) you, in each app that has comments. An edit starts it only for a person whom the comment did not name before. Your own mention does not start it. In a rule of the organization, it starts for the mention of each person. The conditions can use the **Comment type** and the **Record**. They show internal names and ids. A rule of the organization also shows the id of a record that its admin cannot open.
- **A user joins:** starts when a person joins the organization. Only a rule of the organization can use it, because nobody owns a new user. You cannot save a personal rule with it.
- **A web form is sent:** starts for each answer to one form. See [Web forms](help://core:web-forms).
- **On a schedule:** starts at the times that you set.
- **Run manually:** starts only when you choose **Run now**.
- **Send me a notification:** tells the owner of the rule.
- **Send an email:** to any address, with your own subject and text. One rule sends at most 20 emails in an hour.
- **Post to a webhook:** sends the item to a web address. One rule sends at most 60 in an hour. See [Check a webhook of a rule](help://core:rule-webhooks).

The signing secret of a webhook is not shown again after you save it. To change it, type a new one. An empty field keeps the saved one.

## Your rules and the rules of the organization

**My rules** has your own rules. Only you see them, and they work on what you can see. A personal rule sees only the fields that you can read.

**Organization** has rules that work for everyone. Each member sees their names and what starts them. Only an owner or an admin sees their conditions and actions, such as the addresses that they send to, and can make, change or remove them.

A rule of the organization acts with the access of the owner or admin who last changed what it does. A new name, another place in the list, or the switch does not change that. The rule sees each field of the item. Its run history shows values of the items to each owner and admin, also of items that they cannot open.

The list shows this person after **Runs as**. When the person is disabled or no longer an owner or admin, the rule does not run. When the person is deleted, the rule goes off, or it goes to the person who gets the work. The next owner or admin who changes the rule, also with the switch or its place in the list, then takes the place of this person. Only an owner or an admin sees that another person is disabled or has another role now.

A guest cannot use rules.

## Test a rule

**Before you save:** choose **Test against recent items**, or press ⌘⏎. You see how many of the last items match. No action runs. The test shows only items that you can read.

**After you save:** a rule with a schedule, or one that you run manually, has **Run now** in its menu. Its actions really run.

## See what a rule did

Open the menu of the rule and choose **Run history**. The newest run is at the top:

- **Matched:** the conditions matched, and the actions ran.
- **Didn't match:** the trigger started the rule, but a condition did not match. This is no error.
- **Failed:** an action failed. The text below it says why.
- **Running:** the run is not at its end.

Only an owner or an admin sees the runs of a rule of the organization.

Below each run you see its actions. **Skipped** means that an action did not run, with the reason. **Run again** does the same run for the same item, with the rule as it is now.

The history keeps the last 200 runs of a rule. It shows only the start of a long text, with **…** at the end. The actions use more than the history shows. While you have no access to an app, the history of your personal rules does not show the runs of that app, also the older ones.

When a text of an item is very long, an action reads it from the item when it runs. If the item was changed or deleted before that, or you may not see it now, the action uses only the start of the text, with **…** at the end.

One action can use about 1,000,000 characters of long texts together. Each placeholder counts, also when you use the same one again. The other long texts of the item count too, also when the action does not use them. When there is no room, the action uses only the start of the text, with **…** at the end. A web address has only the start of each long text. The conditions always use the full text.

**Your other rules used the time for this event:** the conditions of all your rules together have one second for one item. The rules that come after that do not run for this item. This can occur when rules search in a very long text. Turn off the rules that you do not need, or give them fewer conditions on long texts. This error does not count as a failure of the rule.

An email has at most 1 MiB of text, about 350,000 Chinese characters. A longer text loses its end and gets **…** there, and the email is sent.

When the texts of one item together are longer than about 1.1 million characters, it can be too long for a rule. A text of only English letters can have about 3.4 million. Above that, no rule can use the item, except a rule for a deleted item, which gets the start of each text. The run history then says that the item is too large, and no action was done. This does not count as a failure of the rule.

When the actions of a rule and the answers of a form are very large, about 300,000 characters together, the rule cannot run. The run history then says that the values are too large, and no action was done. This does not count as a failure of the rule.

## A rule that goes off by itself

A rule that fails 20 times in a row goes off, and its owner gets a notification. Read the run history, correct the cause, and turn the rule on again in the list.

Many failures that a value of an item causes do not count. For example, a person types a wrong email address in a form, and the rule sends an answer to that address. The action is skipped, or the history shows an error that does not count. When you may not do an action with such a value, the error does not count too, and the rule stays on. So look at the run history from time to time. The server cannot always see that a value was the cause. A web address that does not answer counts. A skipped run does not set the number of failures back to zero.

Some errors are not the fault of the rule, and they do not count. For example, an item can be too large for the server. The run history says so, and the rule stays on.
