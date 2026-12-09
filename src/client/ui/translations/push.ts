/** The English texts of web push: the control of this device and the other devices. */
export const PUSH_TRANSLATIONS = {
  // Web push. `{time}` is such as "5 minutes ago"; `{device}` is the device name above.
  inbox_push_device: 'Push notifications on this device',
  inbox_push_off:
    'Off. Turn them on to get notifications on this device, even when the app is closed.',
  inbox_push_on: 'On. This device gets the categories you chose for push notifications.',
  inbox_push_turn_on: 'Turn on for this device',
  inbox_push_turn_off: 'Turn off',
  inbox_push_turning_on: 'Turning on…',
  inbox_push_turning_off: 'Turning off…',
  inbox_push_blocked:
    "Notifications are blocked for this site. Allow them in your browser's site settings to turn on push notifications.",
  inbox_push_home_screen:
    'On iPhone and iPad, push notifications only work from the Home Screen. Tap Share, choose Add to Home Screen, and open the app from there.',
  inbox_push_insecure:
    'Push notifications need a secure connection. Open this site over HTTPS to turn them on.',
  inbox_push_brave:
    'Brave blocks push notifications until you turn on "Use Google services for push messaging" in its privacy settings. Turn it on, then try again.',
  inbox_push_failed: 'Push notifications could not be turned on for this device.',
  inbox_push_failed_off: 'Push notifications could not be turned off for this device.',
  inbox_push_retry: 'Try again',
  inbox_push_devices: 'Other devices with push notifications',
  inbox_push_device_name: '{browser} on {platform}',
  inbox_push_device_unknown: 'Unknown browser',
  inbox_push_device_active: 'Active {time}',
  inbox_push_device_active_now: 'Active just now',
  inbox_push_device_remove: 'Remove',
  inbox_push_device_remove_label: 'Remove {device}',
  inbox_push_remove_failed: 'The device could not be removed.',
} satisfies Record<string, string>
