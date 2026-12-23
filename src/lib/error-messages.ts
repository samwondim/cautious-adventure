/**
 * Plain-language messages for the legacy error codes, for the pages and Server Actions of phases 6 and 8 (the
 * cashier and kitchen screens use this table too). Written to the staff member:
 * short, specific, no "An error occurred" (PORT_PLAN.md 18.3.6). A test checks that every code the
 * server can send has an entry here.
 */
export const ERROR_MESSAGES: Record<string, string> = {
  // sign-in and access
  invalid_login: 'That name and PIN do not match an active account.',
  username_and_pin_required: 'Enter your name and PIN.',
  too_many_attempts: 'Too many wrong attempts. Wait a few minutes and try again.',
  server_stopping: 'The server is restarting. Try again in a moment.',
  too_many_streams: 'This device has too many screens open. Close some tabs.',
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
  // the cashier and kitchen screens: orders and payments
  empty_cart: 'Add at least one item first.',
  waitress_cannot_order: 'Placing orders is switched off for waitresses right now. Ask the cashier to enter the order.',
  waiter_required: 'Choose the waitress who took this order.',
  waiter_invalid: 'That waitress is not available. Pick another one.',
  table_in_use: 'This table still has an open order. It can only be used again after that table pays and the payment is confirmed.',
  table_required: 'Write the table number or name first.',
  invalid_item: 'One of those items is no longer on the menu or is out of stock. Reload the page and try again.',
  invalid_quantity: 'The quantity must be a whole number from 1 to 99, and lower than before when reducing.',
  invalid_payment_method: 'Choose one or two of the payment methods shown.',
  invalid_amount: 'The amounts and the tip must be numbers of 0 or more.',
  payment_mismatch: 'The two payment amounts must add up to the total to collect.',
  tip_waiter_required: "You entered a tip. Write the name of the waiter who received it.",
  receipt_required: 'A photo of the receipt is required for CBE, Telebirr and Hiyaw payments.',
  receipt_photo_missing: 'Take the photo of the receipt first, then send it to the cashier.',
  receipt_not_needed: 'This order does not need a payment receipt. The cashier completes it.',
  waitress_cannot_complete: 'Waitresses send the receipt photo to the cashier. The cashier completes the order.',
  not_a_kitchen_item: 'That item does not go to the kitchen.',
  list_too_long: 'That list is too long.',
  // photos
  upload_failed: 'The photo could not be uploaded. Try again.',
  image_required: 'No photo was received. Try again.',
  image_too_large: 'That photo is too large (the limit is 8 MB). Try again.',
  bad_image_type: 'The photo must be a JPG, PNG, WEBP or GIF image.',
  upload_dir_unwritable: 'The server cannot save photos right now. Tell the admin.',
  missing_fields: 'Fill in the name, the category and a price (0 is allowed for a free item).',
  // the connection
  network_error: 'Could not reach the server. Check your connection and try again.',
  bad_response: 'The server sent an answer this page cannot read. Tell the admin and try again.',
};

/** The shape of a refusal from `/api/v1`: the code plus the fields some codes carry. */
export interface ErrorLike {
  error?: string;
  table_no?: unknown;
  waiter_name?: unknown;
  status?: unknown;
}

/**
 * The sentence to show for a refusal. `table_in_use` names the table and the waitress, as the legacy page did; a
 * server error that came as a non-JSON answer names the HTTP status.
 */
export function failureMessage(data: ErrorLike): string {
  if (data.error === 'table_in_use') {
    const table = typeof data.table_no === 'string' || typeof data.table_no === 'number' ? ` ${data.table_no}` : '';
    const waitress = typeof data.waiter_name === 'string' && data.waiter_name ? ` (waitress: ${data.waiter_name})` : '';
    return `Table${table} still has an open order${waitress}. Add the new items to that order with its Add item button, or finish its payment first.`;
  }
  if (data.error === 'bad_response' && typeof data.status === 'number') return `The server answered with status ${data.status}. Tell the admin and try again.`;
  return errorMessage(data.error);
}

/** The message for an error code. An unknown code gets the generic server message, never the raw code. */
export function errorMessage(code: string | undefined): string {
  return (code && ERROR_MESSAGES[code]) || ERROR_MESSAGES.server_error!;
}
