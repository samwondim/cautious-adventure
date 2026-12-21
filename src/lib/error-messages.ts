/**
 * Plain-language messages for the legacy error codes, for the pages and Server Actions of phase 6.
 * (The legacy cashier page keeps its own table in `public/cashier.js`.) Written to the staff member:
 * short, specific, no "An error occurred" (PORT_PLAN.md 18.3.6). A test checks that every code the
 * server can send has an entry here.
 */
export const ERROR_MESSAGES: Record<string, string> = {
  // sign-in and access
  invalid_login: 'That name and PIN do not match an active account.',
  username_and_pin_required: 'Enter your name and PIN.',
  too_many_attempts: 'Too many wrong attempts. Wait a few minutes and try again.',
  not_authenticated: 'Your session expired. Sign in again.',
  not_allowed: 'You are not allowed to do that.',
  admin_required: 'Only the Super Admin can do that.',
  admin_pin_required: 'A Super Admin PIN is needed for that.',
  wrong_admin_pin: 'Wrong Super Admin PIN.',
  bad_origin: 'That request came from an unexpected page. Reload the page and try again.',
  // staff management
  pin_format: 'The PIN must be 4 to 6 digits.',
  pin_in_use: 'Someone else already uses that PIN. Choose a different one.',
  pin_required: 'Set a PIN for this account before activating it.',
  name_required: 'Enter a name.',
  name_in_use: 'A staff member with that name already exists.',
  invalid_role: 'Choose cashier, waitress, kitchen or Super Admin.',
  bad_color: 'Pick a colour from the list.',
  cannot_edit_self: "You can't do that to your own account.",
  cannot_delete_admin: "The last active Super Admin can't be deactivated or deleted.",
  // reports, kitchen, receipts, backups
  bad_dates: 'Choose a valid start and end date.',
  range_too_long: 'Choose a date range of at most 366 days.',
  not_found: 'That could not be found. It may already have been removed. Reload the page.',
  snapshot_failed: 'The backup could not be saved, so nothing was changed. Check the free disk space and try again.',
  reset_not_configured: 'No master reset PIN is set on this system, so a reset is not possible.',
  // guests at a table
  no_table: 'Scan the QR code on your table first, then try again.',
  request_already_open: 'We already told the staff. Someone is on the way.',
  request_cooldown: 'You just asked. Please wait a minute before asking again.',
  too_many_requests: 'Too many requests from this connection. Please ask a waiter in person.',
  invalid_table: 'Each table name must be 1 to 30 letters, digits or spaces (. _ # - are allowed), and there must be at least one.',
  // everything else a page may meet
  invalid_request: 'Something in that request was not right. Reload the page and try again.',
  method_not_allowed: 'That action is not available. Reload the page and try again.',
  server_error: 'Something went wrong on the server. Try again, and tell the admin if it keeps happening.',
  order_not_editable: 'That order can no longer be changed.',
  order_not_found_or_completed: 'That order was already completed or removed.',
  db_connection_failed: 'Could not reach the database. Tell the admin and try again.',
};

/** The message for an error code. An unknown code gets the generic server message, never the raw code. */
export function errorMessage(code: string | undefined): string {
  return (code && ERROR_MESSAGES[code]) || ERROR_MESSAGES.server_error!;
}
