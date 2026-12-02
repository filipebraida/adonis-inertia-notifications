// Adapted from inertiaui/notifications (js/translations.test.ts), MIT, © Protone Media B.V.
import { test } from '@japa/runner'

import {
  DEFAULT_TRANSLATIONS,
  setTranslations,
  trans,
} from '../../../src/client/ui/translations.ts'

test.group('translations', (group) => {
  group.each.teardown(() => setTranslations(DEFAULT_TRANSLATIONS))

  test('renders the English default, and a key without a translation as the key', ({ assert }) => {
    assert.equal(trans('toast_type_error'), 'Error')
    assert.equal(trans('toast_dismiss', { title: 'Saved' }), 'Dismiss: Saved')
    assert.equal(trans('toast_count', { count: 3 }), '×3')
    assert.equal(trans('nope' as never), 'nope')
  })

  test('has a generic text for an item completed without one', ({ assert }) => {
    assert.equal(trans('inbox_result_done'), 'Done')
    setTranslations({ inbox_result_done: 'Feito' })
    assert.equal(trans('inbox_result_done'), 'Feito')
  })

  test('has the English texts of an item', ({ assert }) => {
    assert.equal(
      trans('inbox_item_control', { action: trans('inbox_unarchive'), title: 'Invoice' }),
      'Move to inbox: Invoice'
    )
    assert.equal(trans('inbox_select', { title: 'Invoice' }), 'Select: Invoice')
    assert.equal(trans('inbox_show_more', { count: 2 }), 'Show 2 more')
    assert.equal(trans('inbox_show_less'), 'Show less')
    assert.equal(trans('inbox_unread_state'), 'Unread')
    assert.equal(trans('inbox_just_now'), 'Just now')
  })

  test('has the English texts of the header and the selection bar', ({ assert }) => {
    assert.equal(trans('inbox_title'), 'Notifications')
    assert.equal(trans('inbox_mark_all_as_read'), 'Mark all as read')
    assert.equal(trans('inbox_archive_all'), 'Archive all')
    assert.equal(trans('inbox_more_actions'), 'More actions')
    assert.equal(trans('inbox_all_categories'), 'All categories')
    assert.equal(trans('inbox_selected', { count: 3 }), '3 selected')
    assert.equal(trans('inbox_unarchive_selected'), 'Move selected to inbox')
    assert.equal(trans('inbox_clear_selection'), 'Clear selection')
  })

  test('has the English texts of the panel and the arrival toasts', ({ assert }) => {
    assert.equal(trans('inbox_loading'), 'Loading notifications…')
    assert.equal(trans('inbox_empty'), 'You have no notifications.')
    assert.equal(trans('inbox_empty_unread'), 'You have no unread notifications.')
    assert.equal(trans('inbox_empty_archived'), 'You have no archived notifications.')
    assert.equal(trans('inbox_error'), 'The notifications could not be loaded.')
    assert.equal(trans('inbox_retry'), 'Try again')
    assert.equal(trans('inbox_show_new', { count: 2 }), '2 new')
    assert.equal(trans('inbox_view_all'), 'View all notifications')
    assert.equal(trans('inbox_update_failed'), 'The notification could not be updated.')
    assert.equal(trans('inbox_dismiss_error'), 'Dismiss')
    assert.equal(trans('inbox_toast_view'), 'View')
    assert.equal(trans('inbox_toast_view_alt'), 'Also in your notifications.')
  })

  // Fails if a key of snooze, mute or the actors is missing or its English text differs from the reference.
  test('has the English texts of snooze, mute and the actors', ({ assert }) => {
    const texts: Record<string, string> = {
      inbox_snoozed: 'Snoozed',
      inbox_snooze: 'Snooze',
      inbox_unsnooze: 'Unsnooze',
      inbox_snooze_selected: 'Snooze selected',
      inbox_unsnooze_selected: 'Unsnooze selected',
      inbox_snooze_until: 'Snooze until',
      inbox_snoozed_until: 'Snoozed until {time}',
      inbox_snooze_later_today: 'Later today',
      inbox_snooze_tomorrow: 'Tomorrow',
      inbox_snooze_next_week: 'Next week',
      inbox_empty_snoozed: 'You have no snoozed notifications.',
      inbox_mute: 'Mute thread',
      inbox_unmute: 'Unmute thread',
      inbox_muted: 'Thread muted',
      inbox_actors_and_other: '{name} and {other}',
      inbox_actors_and_others: '{name} and {count} others',
      // Not in the reference: said when stale snooze times are replaced at a click.
      inbox_snooze_times_updated: 'The times were updated',
    }
    for (const [key, text] of Object.entries(texts)) {
      assert.equal((DEFAULT_TRANSLATIONS as Record<string, string>)[key], text, key)
    }
    assert.equal(trans('inbox_snoozed_until', { time: '9:00 AM' }), 'Snoozed until 9:00 AM')
    assert.equal(trans('inbox_actors_and_others', { name: 'Liam', count: 5 }), 'Liam and 5 others')
  })

  test('uses {name} placeholders, leaves unknown ones and repeats known ones', ({ assert }) => {
    setTranslations({ toast_dismiss: '{title} / {title} / {other}' })
    assert.equal(trans('toast_dismiss', { title: 'A' }), 'A / A / {other}')
  })

  test('replaces the defaults and keeps the keys that are left out', ({ assert }) => {
    setTranslations({ toast_type_error: 'Fout' })
    setTranslations({ toast_type_success: 'Gelukt' })
    assert.equal(trans('toast_type_error'), 'Fout')
    assert.equal(trans('toast_type_success'), 'Gelukt')
    assert.equal(trans('toast_type_info'), 'Info')
  })

  test('calls function values with the parameters, such as for plurals', ({ assert }) => {
    setTranslations({
      toast_count: ({ count }) => (count === 1 ? 'once' : `${count} times`),
    })
    assert.equal(trans('toast_count', { count: 1 }), 'once')
    assert.equal(trans('toast_count', { count: 4 }), '4 times')
  })

  test('stores a __proto__ key like any other key', ({ assert }) => {
    setTranslations(JSON.parse('{"__proto__": "Prototype"}'))
    assert.equal(trans('__proto__' as never), 'Prototype')
    assert.equal(trans('toString' as never), 'toString')
  })
})
