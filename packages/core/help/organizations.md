---
title: Members and roles
summary: Invite persons to your organization, and choose what each of them can do
tags: [members, invite, roles, organization, users, remove]
order: 20
---

## What an organization is

An **organization** is one workspace with its own members, apps and data.

## Roles

Each member has one role:

- **Owner**: full control. An owner manages the members, each setting and each
  role.
- **Admin**: manages the members, the settings and the data of the organization.
- **Member**: uses the installed apps each day.
- **Guest**: sees only what somebody shares with this person.

You give only a role that is below your own. So an owner can invite an admin, and
an admin can invite a member or a guest.

## Change a role

1. Open **Settings → Members** and choose the person.
2. Choose the new role. It applies at once, also in the open app of the person.

A guest is in no group. So the app asks you before you make a person a guest. The
person leaves all groups, and does not come back to them with a new role.

The share links of a guest do not work. When you make the person a member again,
they work again.

A person who manages the server cannot be a guest. To make this person a guest,
remove that right first. You cannot do this in the app: the right to manage the
server is changed only on the server.

You can change only a person whose role is below your own, and not your own role.

A new role stops each link that you sent to the person. If the person did not
accept the invite yet, the app asks you first. After the change, choose **Make a
new link** and send it. The new link gives the new role.

## Choose the apps of a member

Choose the person in the list, then go to **Access to apps**. For each app, choose
one of these:

- **Default**: the role decides. A member has full access. A guest uses only what
  people shared with them, with the right of that share, and makes nothing new of
  their own.
- **Full**: the person uses the app and changes its data.
- **Read-only**: the person sees the data and does not change it.
- **None**: the person has no access.

An owner and an admin always have full access to each app.

## Invite a person

1. Open **Settings → Members**.
2. Choose **Invite**.
3. Type the email of the person. The person signs in with this address. The name
   is optional.
4. Choose a role.
5. Choose **Invite**.

The app then shows a link. Copy it and send it to the person, who opens it and
sets a password. The server also sends the link by email, if it is set up to send
email.

The link works for 7 days. Send it only to the person that you invite: the person
who opens it gets the account.

## If the link is lost or too old

The app shows a link only when it is new. To get another one:

1. Open **Settings → Members** and choose the person. An open invite has the mark
   **Invited**.
2. Choose **Make a new link**, or **Email a new link** to send it to an address
   that you type.

The old link stops when you make a new one.

## Withdraw an invite

Choose the person in the list, then choose **Withdraw invite**. The link stops at
once. The person stays in the list, and you can make a new link later.

## Remove a member

A person whom you remove leaves the organization for ever. To stop the sign-in only
for a time, choose **Disable the account** instead.

1. Open **Settings → Members** and choose the person.
2. Choose **Remove from the organization**.
3. Choose what happens to the work:
   - **Keep their work**: the records stay, with the name of the person. Published
     reports go to an owner or an admin. A shared report draft stays, and only the
     people with a share can open it. When its last share goes, the draft is deleted.
     **A report draft that is not shared is deleted.**
     The dialog shows the number of these drafts before the removal. If the app cannot
     count them, the dialog says so, and you can count again or remove. The shared links of
     the person close, and the rules that the person owns stop.
   - **Give their work to another person**: choose the new owner, who also gets all the
     report drafts. No draft is deleted. The list marks each guest. The app then shows
     what the removal does in each app, with the number of records.
4. Type the name of the person, then choose **Remove**. The app can ask for your own
   password first.

The person is signed out at once, and the app passwords, an open invite and the
devices for notifications go too. The name and the picture stay on the work. Nobody
can bring the account back, but you can invite the same email again. That is a new
account, and it does not get the old work.

The personal rules of the person stop at once. The server then turns them off and
deletes their secrets, which can take some minutes. If it cannot, each owner and admin
gets a notification.

An app can refuse the removal, for example because only this person has something
that the others need. The dialog then says what to do first.

Only an owner or an admin can own a rule of the organization. When you give the work
to a member or a guest, these rules go off. An admin who turns one on again becomes its
owner.

A guest also cannot own shared links. When you give the work to a guest, the shared links
of the person close, and visitors cannot open them any more. The links that the guest still
has from an earlier time as a member close too. These links stay closed when the guest
becomes a member again.

A guest gets the reports of the person, published reports too, and can change, share and
delete them. Nobody can delete a report that comes with an app. If you do not want that a
guest gets the reports, choose a member, or keep the work: then the published reports go
to an owner or an admin.

You can remove only a person whose role is below your own.

## Published reports of other people

An owner or an admin can change, unpublish and delete each published report, also the
report of another person. Nobody can delete a report that comes with an app.

**When you unpublish the report of another person and you have no share of it, you lose all
rights to it at once.** It is a draft again, and only its owner and the people with a share
can open it. You cannot publish it again. If its owner was removed and nobody has a share,
the report is deleted. The app asks you before.

## User limit

Your organization can have a limit on the number of its members. Each owner, admin
and member uses one seat, also before the person accepts the invite. A guest and a
disabled account use no seat.

When all seats are in use, **Settings → Members** shows **User limit reached**. You
can then invite only a guest. You also cannot enable an account that needs a seat, or
make a guest a member. To free a seat, disable or remove a person, or make a member a
guest. All other changes still work, also when more seats are in use than the limit.
A person who has an invite can still accept it.

## Find a member

Type a part of the name or of the email in the search field above the list. The
list has the owners first, then the admins, the members and the guests.

To share with many members at once, see [Groups](help://core:groups). For a member
who cannot sign in, see [Help a member sign in](help://core:member-sign-in-help).
