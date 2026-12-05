# `node ace inbox:send`: try a notification out

**Why.** To see how a notification looks (bell, toast, page, mail) an app
had to write its own command: pick the notification, find the user, send
through every channel, print each channel's result. That mechanism is the
same in every app; only the sample data is the app's.

**Approved design (2026-12-05).**

- `node ace inbox:send [notification] [user]`; it asks for what is left out.
- The notifications are the ones Facteur already discovered in `app/`
  (`*_notification.ts`, `facteur.discoverer.discoverNotifications()`), no
  search of our own. Only a class with `static sample(to)` is listed; it
  returns the params (or a promise of them), given the notifiable, so a
  sample can use the user's name or language. A notification is named by
  its `options.name` (Facteur requires it).
- The user: `findNotifiable(search)` in `config/inbox.ts`, given what was
  typed (an id, an email: the app decides); `null` means not found.
- It sends with `.throwOnError(false)` and prints `channel: sent` or
  `channel: failed (reason)`; a failed channel, an unknown notification or
  user, a missing hook or Facteur gives exit 1.

**Approaches considered.** Keep the command in the starter kit (every app
copies it), or a list of samples in the config (a second place to keep in
step with the classes). The user picked the command in the lib with
`sample()` on the class.

**Non-goals.** No workflow around the send (no `unlessReadWithin`, no
digest hold change); no fake data generator.
