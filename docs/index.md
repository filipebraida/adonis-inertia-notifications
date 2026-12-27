---
layout: landing
sidebar: false
pageClass: landing
title: adonis-inertia-notifications
titleTemplate: Notifications for AdonisJS and Inertia
description: A notification inbox, a bell and toasts for AdonisJS apps that use Inertia, with React or Vue.
home:
  note: AdonisJS and Inertia, in React and Vue
  title: Send it on the server. It is already on their screen.
  text: A notification inbox, a bell and toasts for your app. You declare the message beside your mail, and every page that person has open keeps up.
  start: { text: Get started, link: /start/getting-started }
  command: node ace add adonis-inertia-notifications
  code: { title: Your code, text: One class for every channel., runs: 6 }
  demo: { title: Their page, text: 'The toast, the count and the list, without a reload.', run: Run it }
  features:
    title: What each person gets
    all: All the docs
    items:
      - title: Inbox
        text: Read, archive and act on each item, with counts that stay current on every page.
        link: /interface/bell
      - title: Toasts
        text: Sent from a controller, they survive the redirect.
        link: /sending/toasts
      - title: Realtime
        text: Arrivals without a reload, through Transmit.
        link: /delivery/realtime
      - title: Preferences
        text: Each person picks what reaches them, by category and channel.
        link: /people/preferences
      - title: Digests and hours
        text: Mail once a day, and quiet outside the hours they choose.
        link: /people/digests
      - title: Web push
        text: System notifications, even with the site closed.
        link: /delivery/web-push
  agents:
    title: Your coding agent can read it too
    items:
      - title: A skill in the npm package
        text: It matches the version you installed, so your agent follows the API you have.
      - title: llms.txt
        text: An index of every page, with full links.
        link: /llms.txt
      - title: Every page as Markdown
        text: Add .md to the address of any page.
    text: 'One line in your AGENTS.md or CLAUDE.md is enough:'
    line: For notifications, read node_modules/adonis-inertia-notifications/skills/adonis-inertia-notifications/SKILL.md first.
    more: { text: More for coding agents, link: /start/coding-agents }
---

<!-- mirror: tests/types/readme/home_invoice_paid.ts -->

```ts
// app/notifications/invoice_paid.ts
class InvoicePaid extends Notification<User, Params> {
  static options = {
    name: 'invoice-paid',
    deliverBy: { inbox: true },
  }

  asInboxMessage() {
    const { id, number } = this.params.invoice
    return InboxMessage.make('Invoice {number} was paid', { number })
      .body('Paid by card')
      .toRoute('invoices.show', { id })
      .from(this)
  }
}

await facteur
  // From a controller, a job or a command
  .notification(InvoicePaid)
  .params({ invoice })
  .to(user)
  .send()
```
