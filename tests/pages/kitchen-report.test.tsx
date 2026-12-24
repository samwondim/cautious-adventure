import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { kdsLog } from '../../src/db/schema';
import { createTestApp, type TestApp } from '../helpers/app';
import { redirectOf, request, resetRequest } from '../helpers/next-headers-mock';
import { html, signInAs, text } from '../helpers/pages';
import { addKdsLog, addMenuItem } from '../helpers/seed';

vi.mock('next/headers', async () => (await import('../helpers/next-headers-mock')).nextHeadersMock);
const revalidatePath = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));

import KitchenReportPage from '../../app/(staff)/reports/kitchen/page';
import { removeKitchenLine } from '../../app/(staff)/reports/kitchen/actions';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
  resetRequest();
  revalidatePath.mockClear();
  await addMenuItem(app, { id: 7, name: 'Burger', category: 'Food' });
});
afterEach(() => app.cleanup());

const render = async (query: Record<string, string> = {}) => html(await KitchenReportPage({ searchParams: Promise.resolve(query) }));
const TODAY = '2026-12-21T07:00:00.000Z';

describe('/reports/kitchen access', () => {
  it('needs a session, and is for the Super Admin only', async () => {
    expect(await redirectOf(() => render({ show: 'diff' }))).toBe('/login?next=%2Freports%2Fkitchen%3Fshow%3Ddiff');
    for (const role of ['cashier', 'waitress'] as const) {
      resetRequest();
      await signInAs(app, `User ${role}`, role);
      expect(text(await render())).toContain('Not allowed');
    }
    resetRequest();
    await signInAs(app, 'Cook', 'kitchen');
    expect(await redirectOf(() => render())).toBe('/kds');
    resetRequest();
    await signInAs(app, 'Boss', 'admin');
    expect(text(await render())).toContain('Kitchen report');
  });
});

describe('/reports/kitchen page', () => {
  it('shows the cards, the cooked table, the check and the flagged lines', async () => {
    await signInAs(app, 'Boss', 'admin');
    await addKdsLog(app, { orderId: 4001, menuItemId: 7, name: 'Burger', quantity: 3, table: 'T4', readyAt: TODAY, prepSeconds: 245, readyBy: 'Hana' });
    const markup = await render();
    const plain = text(markup);
    expect(plain).toContain('Items cooked');
    expect(plain).toContain('4m 05s');
    expect(plain).toContain('3x Burger');
    expect(plain).toContain('Hana');
    expect(plain).toContain('Deleted order');
    expect(plain).toContain('Deleted item');
    expect(plain).toContain('+3'); // difference: nothing was sold
    expect(markup).toContain('data-testid="flagged-note"');
    expect(markup).toContain('aria-label="Remove 3x Burger from the kitchen log"');
  });

  it('narrows the check to the differences and says when everything matches', async () => {
    await signInAs(app, 'Boss', 'admin');
    expect(text(await render({ show: 'diff' }))).toContain('Every dish matches in this range.');
    expect(text(await render())).toContain('No kitchen dishes were cooked or sold in this range.');
  });

  it('is empty-state safe for a range with nothing', async () => {
    await signInAs(app, 'Boss', 'admin');
    const plain = text(await render({ start: '2026-01-05', end: '2026-01-05' }));
    expect(plain).toContain('Nothing was marked ready in this range.');
    expect(plain).toContain('No dishes were sent out in this range.');
  });
});

describe('removeKitchenLine action', () => {
  it('is refused with no session, for every other role, and for a bad id', async () => {
    const id = await addKdsLog(app, { orderId: 1, menuItemId: 7, name: 'Burger', readyAt: TODAY });
    expect(await removeKitchenLine(id)).toMatchObject({ ok: false, error: 'not_authenticated' });
    for (const role of ['cashier', 'waitress', 'kitchen'] as const) {
      resetRequest();
      await signInAs(app, `User ${role}`, role);
      expect(await removeKitchenLine(id)).toMatchObject({ ok: false, error: 'not_allowed' });
    }
    resetRequest();
    await signInAs(app, 'Boss', 'admin');
    for (const bad of [0, -1, 1.5, Number.NaN, '3' as unknown as number]) expect(await removeKitchenLine(bad)).toMatchObject({ ok: false, error: 'invalid_request' });
    expect(await app.db.select().from(kdsLog).orderBy(kdsLog.id)).toHaveLength(1);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('is refused after the session expired', async () => {
    const id = await addKdsLog(app, { orderId: 1, menuItemId: 7, name: 'Burger', readyAt: TODAY });
    await signInAs(app, 'Boss', 'admin');
    app.advance(301);
    expect(await removeKitchenLine(id)).toMatchObject({ ok: false, error: 'not_authenticated' });
    expect(await app.db.select().from(kdsLog).where(eq(kdsLog.id, id)).orderBy(kdsLog.id)).toHaveLength(1);
  });

  it('removes the line for the admin, then answers not_found for the same line, with a plain message', async () => {
    const id = await addKdsLog(app, { orderId: 1, menuItemId: 7, name: 'Burger', readyAt: TODAY });
    await signInAs(app, 'Boss', 'admin');
    expect(await removeKitchenLine(id)).toEqual({ ok: true });
    expect(await app.db.select().from(kdsLog).orderBy(kdsLog.id)).toHaveLength(0);
    expect(revalidatePath).toHaveBeenCalledWith('/reports/kitchen');
    const again = await removeKitchenLine(id);
    expect(again).toMatchObject({ ok: false, error: 'not_found' });
    expect(again.ok === false && again.message).toContain('could not be found');
    expect(request.written.size).toBe(0);
  });
});
