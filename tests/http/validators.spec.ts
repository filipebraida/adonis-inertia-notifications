import { test } from '@japa/runner'

import { defineConfig } from '../../src/define_config.js'
import {
  batchValidator,
  listValidator,
  MAX_SNOOZE_DAYS,
  preferencesUpdateValidator,
  snoozeValidator,
} from '../../src/http/validators.js'
import type { InboxConfig } from '../../src/types.js'

const DAY = 24 * 60 * 60 * 1000
const at = (offset: number) => new Date(Date.now() + offset).toISOString()
const ID = '0192f1c0-7a3b-7c1e-9d4f-3b2a1c0d9e8f'

/** Resolves to the validation messages, or `[]` when the payload passes. */
async function errorsOf(run: () => Promise<unknown>): Promise<string[]> {
  try {
    await run()
    return []
  } catch (error) {
    return ((error as { messages?: Array<{ field: string }> }).messages ?? []).map(
      (message) => message.field
    )
  }
}

test.group('snoozeValidator', () => {
  // Fails if the rule stops bounding `until` from below (with the clock skew).
  test('refuses a time in the past, beyond a minute of clock skew', async ({ assert }) => {
    assert.deepEqual(await errorsOf(() => snoozeValidator.validate({ until: at(-5 * 60_000) })), [
      'until',
    ])
    // Half a minute behind: a client clock running slow still snoozes.
    const skewed = await snoozeValidator.validate({ until: at(-30_000) })
    assert.instanceOf(skewed.until, Date)
  })

  // Fails if the cap goes, which MySQL's TIMESTAMP (ending in 2038) needs.
  // The rule alone, with the clock fixed: `until` is 200 ms inside the
  // skew bound, but its whole second (the value stored and checked again by
  // the manager) is outside it. Fails if the rule compares the raw time
  // instead of the time floored to the second (the controller's RangeError
  // safety net would hide that in the HTTP test).
  test('compares the time as stored, cut to the second', async ({ assert }) => {
    // In the past: a faked clock ahead would push `v7()` into the future.
    const now = 1_700_000_000_500
    const realNow = Date.now
    Date.now = () => now
    try {
      const bound = now - 60_000
      const inside = new Date(bound + 200).toISOString()
      assert.deepEqual(await errorsOf(() => snoozeValidator.validate({ until: inside })), ['until'])
      // Its whole second is the bound's next one: in.
      const nextSecond = new Date(Math.ceil(bound / 1000) * 1000).toISOString()
      assert.deepEqual(await errorsOf(() => snoozeValidator.validate({ until: nextSecond })), [])
    } finally {
      Date.now = realNow
    }
  })

  test(`refuses more than ${MAX_SNOOZE_DAYS} days ahead`, async ({ assert }) => {
    assert.equal(MAX_SNOOZE_DAYS, 366)
    assert.deepEqual(
      await errorsOf(() => snoozeValidator.validate({ until: at(MAX_SNOOZE_DAYS * DAY + 60_000) })),
      ['until']
    )
    assert.deepEqual(
      await errorsOf(() => snoozeValidator.validate({ until: '2040-01-01T00:00:00Z' })),
      ['until']
    )
    const edge = await snoozeValidator.validate({ until: at(MAX_SNOOZE_DAYS * DAY - 60_000) })
    assert.instanceOf(edge.until, Date)
  })

  // Fails if an offset is ignored or turned into the server's local time.
  test('accepts ISO with a time zone and reads it as that instant', async ({ assert }) => {
    const target = new Date(Date.now() + DAY)
    target.setUTCMilliseconds(0)
    const shifted = new Date(target.getTime() - 3 * 60 * 60 * 1000)
    // The same instant, written at UTC-03:00.
    const local = shifted.toISOString().replace('Z', '-03:00')
    const { until } = await snoozeValidator.validate({ until: local })
    assert.equal(until.getTime(), target.getTime())
    const utc = await snoozeValidator.validate({ until: target.toISOString() })
    assert.equal(utc.until.getTime(), target.getTime())
  })

  // Fails if a date without a zone is accepted: it would be read in the
  // server's zone, which is not the user's.
  test('refuses a date without a time zone, or not a date at all', async ({ assert }) => {
    const local = at(DAY).replace('Z', '')
    for (const until of [local, 'tomorrow', '', 3, null]) {
      assert.deepEqual(
        await errorsOf(() => snoozeValidator.validate({ until })),
        ['until'],
        String(until)
      )
    }
    assert.deepEqual(await errorsOf(() => snoozeValidator.validate({})), ['until'])
  })

  // Fails if the zone pattern goes loose (case-insensitive, optional colon)
  // or too strict: only an uppercase `Z` or a `±HH:MM` offset are taken.
  test('takes only `Z` or a `±HH:MM` offset as the zone', async ({ assert }) => {
    const base = at(DAY).replace(/\.\d+Z$/, '')
    for (const zone of ['Z', '+03:00', '-03:30', '+00:00']) {
      const { until } = await snoozeValidator.validate({ until: base + zone })
      assert.instanceOf(until, Date, zone)
    }
    // With fractional seconds and with no seconds at all.
    for (const until of [at(DAY), base.slice(0, 16) + '+01:00']) {
      const valid = await snoozeValidator.validate({ until })
      assert.instanceOf(valid.until, Date, until)
    }
    for (const zone of ['z', '+0300', '-0330', '+03', '+3:00', 'UTC', ' Z']) {
      assert.deepEqual(
        await errorsOf(() => snoozeValidator.validate({ until: base + zone })),
        ['until'],
        zone
      )
    }
  })
})

test.group('batchValidator', () => {
  // Fails if snoozing in bulk can go without a time.
  test('requires `until` only when the action is snooze', async ({ assert }) => {
    assert.deepEqual(
      await errorsOf(() => batchValidator.validate({ action: 'snooze', ids: [ID] })),
      ['until']
    )
    const snooze = await batchValidator.validate({ action: 'snooze', ids: [ID], until: at(DAY) })
    assert.instanceOf('until' in snooze ? snooze.until : null, Date)
    const unsnooze = await batchValidator.validate({ action: 'unsnooze', ids: [ID] })
    assert.equal(unsnooze.action, 'unsnooze')
    const read = await batchValidator.validate({ action: 'read', ids: [ID] })
    assert.equal(read.action, 'read')
  })

  // Fails if `until` is validated for an action that never reads it: a
  // stale value left in the body of a read or an unsnooze would be a 422.
  test('ignores `until` when the action is not snooze', async ({ assert }) => {
    for (const action of ['read', 'unsnooze', 'archive'] as const) {
      for (const until of [at(-DAY), 'tomorrow', 3]) {
        const valid = await batchValidator.validate({ action, ids: [ID], until })
        assert.equal(valid.action, action)
        assert.notProperty(valid, 'until', `${action} ${until}`)
      }
    }
  })

  // Fails if the batch `until` skips the snooze bounds.
  test('holds a batch `until` to the snooze bounds', async ({ assert }) => {
    assert.deepEqual(
      await errorsOf(() =>
        batchValidator.validate({ action: 'snooze', ids: [ID], until: at(-DAY) })
      ),
      ['until']
    )
  })

  // Fails if mute slips into the batch actions: it is per group, not per id.
  test('does not take mute', async ({ assert }) => {
    assert.deepEqual(await errorsOf(() => batchValidator.validate({ action: 'mute', ids: [ID] })), [
      'action',
    ])
  })
})

test.group('listValidator', () => {
  // Fails if the list route refuses the Snoozed tab's filter.
  test('accepts filter=snoozed', async ({ assert }) => {
    const validator = listValidator(defineConfig())
    const { filter } = await validator.validate({ filter: 'snoozed' })
    assert.equal(filter, 'snoozed')
    assert.deepEqual(await errorsOf(() => validator.validate({ filter: 'muted' })), ['filter'])
  })
})

test.group('preferencesUpdateValidator', () => {
  const base: InboxConfig = {
    categories: { billing: { label: 'Billing', digest: true } },
    preferences: { channels: { inbox: {}, mail: {} } },
  }
  const digests: InboxConfig['digests'] = {
    url: 'https://app.acme.test',
    notifiableOf: () => null,
    frequencies: ['daily', 'weekly'],
  }
  const all = preferencesUpdateValidator(defineConfig({ ...base, digests, notificationHours: {} }))
  const plain = preferencesUpdateValidator(
    defineConfig({ ...base, categories: { billing: { label: 'Billing' } } })
  )

  // Fails if a value the manager would refuse or ignore passes as saved:
  // a frequency not offered, a zone that is not one (or a fixed offset), a
  // range not `HH:MM-HH:MM`, more than 4 ranges in a day.
  test('refuses a frequency not offered, a bad zone and bad ranges', async ({ assert }) => {
    const fields = (body: object) => errorsOf(() => all.validate(body))
    assert.deepEqual(await fields({ frequencies: { billing: 'hourly' } }), ['frequencies.billing'])
    assert.deepEqual(await fields({ frequencies: { billing: 'nightly' } }), ['frequencies.billing'])
    for (const timezone of ['Mars/Olympus', '+03:00', '-0300', 'UTC+3', '', 3]) {
      assert.deepEqual(await fields({ timezone }), ['timezone'], String(timezone))
    }
    assert.deepEqual(await fields({ notificationHours: { days: { monday: ['7-22'] } } }), [
      'notificationHours.days.monday.0',
    ])
    assert.deepEqual(await fields({ notificationHours: { days: { monday: ['25:00-26:00'] } } }), [
      'notificationHours.days.monday.0',
    ])
    const five = ['01:00-02:00', '03:00-04:00', '05:00-06:00', '07:00-08:00', '09:00-10:00']
    assert.deepEqual(await fields({ notificationHours: { days: { monday: five } } }), [
      'notificationHours.days.monday',
    ])
    assert.deepEqual(await fields({ notificationHours: { enabled: 'yes' } }), [
      'notificationHours.enabled',
    ])
  })

  // Fails if a valid body is refused or changed on the way (beyond the zone's spelling).
  test('passes a valid body, with the zone in its spelling', async ({ assert }) => {
    assert.deepEqual(
      await all.validate({
        frequencies: { billing: 'weekly', team: 'instant' },
        timezone: 'america/sao_paulo',
        notificationHours: { enabled: true, days: { monday: ['22:00-06:00'], sunday: [] } },
      }),
      {
        frequencies: { billing: 'weekly', team: 'instant' },
        timezone: 'America/Sao_Paulo',
        notificationHours: { enabled: true, days: { monday: ['22:00-06:00'], sunday: [] } },
      }
    )
    assert.deepEqual(await all.validate({ timezone: 'Asia/Kolkata' }), {
      timezone: 'Asia/Kolkata',
    })
  })

  // Fails if a key of a feature that is off is accepted (and silently
  // dropped), or the body without the features changes its errors.
  test('refuses the keys of a feature that is off', async ({ assert }) => {
    const fields = (body: object) => errorsOf(() => plain.validate(body))
    assert.deepEqual(await fields({ frequencies: { billing: 'daily' } }), ['frequencies'])
    assert.deepEqual(await fields({ timezone: 'UTC' }), ['timezone'])
    assert.deepEqual(await fields({ notificationHours: { enabled: true } }), ['notificationHours'])
    const empty = await fields({})
    assert.deepEqual(empty.sort(), ['channels', 'preferences'])
    const hoursOnly = preferencesUpdateValidator(
      defineConfig({
        ...base,
        categories: { billing: { label: 'Billing' } },
        notificationHours: {},
      })
    )
    assert.deepEqual(await errorsOf(() => hoursOnly.validate({ frequencies: {} })), ['frequencies'])
    assert.deepEqual(await hoursOnly.validate({ timezone: 'UTC' }), { timezone: 'UTC' })
  })

  // Fails if an empty body passes once the features are on.
  test('needs something to save', async ({ assert }) => {
    const empty = await errorsOf(() => all.validate({}))
    assert.deepEqual(empty.sort(), [
      'channels',
      'frequencies',
      'notificationHours',
      'preferences',
      'timezone',
    ])
  })
})
