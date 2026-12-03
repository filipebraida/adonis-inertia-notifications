import type { PreferencesResponse } from '../../../src/wire.ts'

/**
 * The table whose markup `tests/fixtures/preferences_markup.html` pins: what
 * `<NotificationPreferences>` rendered before web push, which it must still
 * render while the shared prop has no `push`. In-app, email (with its own
 * switch) and push columns, a group, a locked category, and a push switch
 * whose category is on in the app.
 */
export const PIN_TABLE: PreferencesResponse = {
  channels: [
    {
      key: 'inbox',
      label: 'In the app',
      globalSwitch: false,
      enabled: true,
      digest: false,
      inbox: true,
      push: false,
    },
    {
      key: 'mail',
      label: 'Email',
      globalSwitch: true,
      enabled: true,
      digest: false,
      inbox: false,
      push: false,
    },
    {
      key: 'push',
      label: 'Push',
      globalSwitch: false,
      enabled: true,
      digest: false,
      inbox: false,
      push: true,
    },
  ],
  groups: [{ key: 'social', label: 'Social', description: 'People you work with.' }],
  categories: [
    {
      key: 'billing',
      label: 'Billing',
      description: 'Invoices and receipts.',
      group: null,
      locked: false,
      channels: { inbox: true, mail: true, push: true },
      frequency: null,
    },
    {
      key: 'comments',
      label: 'Comments',
      description: null,
      group: 'social',
      locked: false,
      channels: { inbox: true, push: false },
      frequency: null,
    },
    {
      key: 'security',
      label: 'Security',
      description: null,
      group: null,
      locked: true,
      channels: { inbox: true, mail: true },
      frequency: null,
    },
  ],
}
