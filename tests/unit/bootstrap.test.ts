import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { staff } from '../../src/db/schema';
import { BootstrapError, bootstrapAdmin } from '../../src/server/auth/bootstrap';
import { verifyPin } from '../../src/server/auth/pin';
import { createTestApp, type TestApp } from '../helpers/app';

describe('bootstrapAdmin', () => {
  let app: TestApp;
  beforeEach(async () => {
    app = await createTestApp();
  });
  afterEach(() => app.cleanup());

  const code = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      if (e instanceof BootstrapError) return e.code;
      throw e;
    }
    return 'ok';
  };

  it('creates an active admin with a hashed PIN', async () => {
    const created = await bootstrapAdmin(app.db, { name: '  Owner ', pin: '4821' });
    const row = (await app.db.select().from(staff).where(eq(staff.id, created.id)))[0]!;
    expect(row).toMatchObject({ name: 'Owner', role: 'admin', active: true, deletedAt: null });
    expect(row.pinHash).not.toContain('4821');
    expect(await verifyPin('4821', row.pinHash!)).toBe(true);
  });

  it('refuses a bad PIN format and an empty name', async () => {
    expect(await code(bootstrapAdmin(app.db, { name: 'Owner', pin: '12' }))).toBe('pin_format');
    expect(await code(bootstrapAdmin(app.db, { name: '   ', pin: '1234' }))).toBe('name_required');
  });

  it('refuses a taken name, ignoring case, including deleted accounts', async () => {
    await app.addStaff({ name: 'Abel', pin: '1111', role: 'cashier' });
    await app.addStaff({ name: 'Gone', pin: null, active: false, deleted: true });
    expect(await code(bootstrapAdmin(app.db, { name: 'abel', pin: '2222' }))).toBe('name_in_use');
    expect(await code(bootstrapAdmin(app.db, { name: 'Gone', pin: '2222' }))).toBe('name_in_use');
  });

  it('refuses a PIN another active account uses', async () => {
    await app.addStaff({ name: 'Abel', pin: '1111' });
    expect(await code(bootstrapAdmin(app.db, { name: 'Owner', pin: '1111' }))).toBe('pin_in_use');
  });

  it('refuses when an active admin exists unless forced', async () => {
    await bootstrapAdmin(app.db, { name: 'Owner', pin: '1111' });
    expect(await code(bootstrapAdmin(app.db, { name: 'Second', pin: '2222' }))).toBe('admin_exists');
    expect(await code(bootstrapAdmin(app.db, { name: 'Second', pin: '2222', force: true }))).toBe('ok');
    expect(await app.db.select().from(staff).where(eq(staff.role, 'admin')).orderBy(staff.id)).toHaveLength(2);
  });

  it('does not count an inactive admin as existing', async () => {
    await app.addStaff({ name: 'Old', pin: '1111', role: 'admin', active: false });
    expect(await code(bootstrapAdmin(app.db, { name: 'Owner', pin: '2222' }))).toBe('ok');
  });
});
