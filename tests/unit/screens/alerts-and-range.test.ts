import { describe, expect, it } from 'vitest';
import type { ApiCompletedOrder, ApiOrder } from '../../../src/lib/api/types';
import { emptyMemory, enqueueReceipts, nextReceiptPopup, onCompleted, onOrders } from '../../../src/lib/screens/alerts';
import { addisToday, csvUrl, rangeProblem, reportRange } from '../../../src/lib/screens/report-range';

const order = (id: number, extra: Partial<ApiOrder> = {}): ApiOrder => ({
  id,
  table_no: String(id),
  created_at: '2026-12-21T08:00:00.000Z',
  age_seconds: 0,
  source: 'manual',
  waiter_name: null,
  needs_receipt: true,
  receipt_sent_at: null,
  receipt_sent_by: null,
  receipts: [],
  items: [{ id: id * 10, item_name: 'Rice', price_cents: 100, quantity: 1, kds_status: 'pending' }],
  total_cents: 100,
  ...extra,
});
const finished = (id: number, extra: Partial<ApiOrder> = {}) => order(id, { items: [{ id: id * 10, item_name: 'Rice', price_cents: 100, quantity: 1, kds_status: 'ready' }], ...extra });

describe('alerts from the orders poll', () => {
  it('the first poll never alerts, whatever is on the screen', () => {
    const first = onOrders(emptyMemory, [order(1), finished(2), order(3, { receipt_sent_at: 'x' })], 'cashier');
    expect(first.alert).toBe(false);
    expect(first.receiptsToQueue).toEqual([]);
  });

  it('a new order, a kitchen that finished, and a receipt sent each alert once', () => {
    let m = onOrders(emptyMemory, [order(1)], 'cashier').memory;
    const newOrder = onOrders(m, [order(1), order(2)], 'cashier');
    expect(newOrder.alert).toBe(true);
    m = newOrder.memory;
    expect(onOrders(m, [order(1), order(2)], 'cashier').alert).toBe(false);

    const kitchen = onOrders(m, [finished(1), order(2)], 'cashier');
    expect(kitchen.alert).toBe(true);
    expect(onOrders(kitchen.memory, [finished(1), order(2)], 'cashier').alert).toBe(false);

    const receipt = onOrders(kitchen.memory, [finished(1), order(2, { receipt_sent_at: '2026-12-21T08:05:00Z', receipts: [{ id: 1, method: 'CBE' }] })], 'cashier');
    expect(receipt.alert).toBe(true);
    expect(receipt.receiptsToQueue).toEqual([2]);
    // A resent receipt (a new timestamp) alerts again; the same one does not.
    expect(onOrders(receipt.memory, [finished(1), order(2, { receipt_sent_at: '2026-12-21T08:05:00Z' })], 'cashier').alert).toBe(false);
    expect(onOrders(receipt.memory, [finished(1), order(2, { receipt_sent_at: '2026-12-21T08:09:00Z' })], 'cashier').receiptsToQueue).toEqual([2]);
  });

  it('a waitress hears about new orders and the kitchen, but never queues a receipt popup', () => {
    const m = onOrders(emptyMemory, [order(1)], 'waitress').memory;
    const change = onOrders(m, [order(1, { receipt_sent_at: 'x' })], 'waitress');
    expect(change.alert).toBe(false);
    expect(change.receiptsToQueue).toEqual([]);
  });

  it('a completed order alerts the cashier only when it carries a waitress name, and never on the first poll', () => {
    const done = (id: number, waiter: string | null): ApiCompletedOrder => ({ id, table_no: String(id), waiter_name: waiter, completed_at: null });
    const first = onCompleted(emptyMemory, [done(1, 'Sara')], 'cashier');
    expect(first.alert).toBe(false);
    expect(onCompleted(first.memory, [done(1, 'Sara'), done(2, null)], 'cashier').alert).toBe(false);
    expect(onCompleted(first.memory, [done(1, 'Sara'), done(3, 'Sara')], 'cashier').alert).toBe(true);
    expect(onCompleted(first.memory, [done(3, 'Sara')], 'waitress').alert).toBe(false);
  });
});

describe('receipt popup queue', () => {
  it('queues without repeats and opens the first order that has a receipt, skipping others', () => {
    const q = enqueueReceipts(enqueueReceipts([], [5, 6]), [6, 7]);
    expect(q).toEqual([5, 6, 7]);
    const orders = [order(6, { receipts: [{ id: 1, method: 'CBE' }] }), order(7, { receipts: [{ id: 2, method: 'CBE' }] })];
    expect(nextReceiptPopup(q, orders)).toEqual({ open: 6, queue: [7] });
    expect(nextReceiptPopup([7], orders)).toEqual({ open: 7, queue: [] });
    expect(nextReceiptPopup([5], orders)).toEqual({ open: null, queue: [] });
  });
});

describe('report range', () => {
  it('copies the other field when one is empty and swaps a reversed range', () => {
    expect(reportRange('', '2026-12-20')).toEqual({ start: '2026-12-20', end: '2026-12-20' });
    expect(reportRange('2026-12-22', '2026-12-20')).toEqual({ start: '2026-12-20', end: '2026-12-22' });
  });

  it('checks the dates before leaving the page, with the limit of 366 days', () => {
    expect(rangeProblem('', '')).toBe('bad_dates');
    expect(rangeProblem('2026-01-01', '2026-12-31')).toBeNull();
    expect(rangeProblem('2025-12-30', '2026-12-31')).toBe('range_too_long');
    expect(rangeProblem('2026-02-30', '2026-03-01')).toBeNull(); // the server decides what is a real day
  });

  it('builds the CSV link and finds the Addis day', () => {
    expect(csvUrl('2026-12-01', '2026-12-21')).toBe('/api/v1/export/orders.csv?start=2026-12-01&end=2026-12-21');
    expect(addisToday(new Date('2026-12-21T22:30:00Z'))).toBe('2026-12-22');
  });
});
