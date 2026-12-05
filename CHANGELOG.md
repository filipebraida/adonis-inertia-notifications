# Changelog

## Unreleased

- `node ace inbox:send [notification] [user]` sends one of the app's
  notifications to a user, through every channel, with the params of its
  class's `static sample(to)`, and prints each channel's result. The user
  comes from the new `findNotifiable` option. See
  [Try a notification out](docs/sending.md#try-a-notification-out).

## 0.1.0

First release: in-app notifications for AdonisJS 7 apps with Inertia, in
React and Vue 3. See the [README](README.md) for what it does and
[Getting started](docs/getting-started.md) to install it.
