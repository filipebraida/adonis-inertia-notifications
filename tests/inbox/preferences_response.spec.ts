import { test } from '@japa/runner'

import { defineConfig } from '../../src/define_config.js'
import { StoredPreferences, preferencesResponse } from '../../src/inbox/preferences.js'

/**
 * The listing's `timezone` (final review B, I-1): the zone the hours and
 * digests run in. The app's `timezoneOf` outranks the zone saved, so the
 * editor's "Times in {zone}" must name the hook's answer when there is one.
 */

const config = defineConfig({
  categories: { comments: { label: 'Comments' } },
  preferences: { channels: { mail: { label: 'Email' } } },
  notificationHours: {},
})
const features = { digests: null, hours: config.notificationHours }

const stored = (timezone?: string) =>
  new StoredPreferences([
    {
      category: '*',
      channel: '*',
      tenant_id: '',
      enabled: null,
      settings: timezone === undefined ? {} : { timezone },
    } as any,
  ])

test.group('preferencesResponse | timezone', () => {
  test('the zone saved, without a hook', ({ assert }) => {
    const answer = preferencesResponse(
      config.preferences,
      stored('America/Sao_Paulo'),
      null,
      features
    )
    assert.equal(answer.timezone, 'America/Sao_Paulo')
    assert.isNull(preferencesResponse(config.preferences, stored(), null, features).timezone)
  })

  // Fails if the editor would name the saved zone while the hours run in
  // the zone the app's `timezoneOf` answers.
  test('the zone the hook answers outranks the one saved', ({ assert }) => {
    const answer = preferencesResponse(
      config.preferences,
      stored('America/Sao_Paulo'),
      null,
      features,
      'America/New_York'
    )
    assert.equal(answer.timezone, 'America/New_York')
    const none = preferencesResponse(config.preferences, stored(), null, features, 'Europe/Paris')
    assert.equal(none.timezone, 'Europe/Paris')
    // A hook that answers nothing: the zone saved.
    const fallback = preferencesResponse(
      config.preferences,
      stored('America/Sao_Paulo'),
      null,
      features,
      null
    )
    assert.equal(fallback.timezone, 'America/Sao_Paulo')
  })

  test('no timezone key while digests and hours are off, hook or not', ({ assert }) => {
    const answer = preferencesResponse(
      config.preferences,
      stored('America/Sao_Paulo'),
      null,
      { digests: null, hours: null },
      'America/New_York'
    )
    assert.notProperty(answer, 'timezone')
  })
})
