import bcrypt from 'bcryptjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkNewPin, findPinOwner, hashPin, isValidPinFormat, normaliseBcryptPrefix, verifyPin } from '../../src/server/auth/pin';
import { createTestApp, type TestApp } from '../helpers/app';

describe('PIN hashing', () => {
  it('hashes and verifies', async () => {
    const hash = await hashPin('4821');
    expect(hash).toMatch(/^\$2[ab]\$/);
    expect(await verifyPin('4821', hash)).toBe(true);
    expect(await verifyPin('4822', hash)).toBe(false);
  });

  it('verifies legacy $2y$ hashes by normalising the prefix to $2b$', async () => {
    const b = bcrypt.hashSync('654321', 4);
    const legacy = `$2y$${b.slice(4)}`; // what PHP password_hash writes
    expect(legacy.startsWith('$2y$')).toBe(true);
    expect(normaliseBcryptPrefix(legacy)).toBe(`$2b$${b.slice(4)}`);
    expect(await verifyPin('654321', legacy)).toBe(true);
    expect(await verifyPin('654322', legacy)).toBe(false);
  });

  it('verifies the sample hash from the PHP password_hash documentation', async () => {
    const phpHash = '$2y$07$BCryptRequires22Chrcte/VlQH0piJtjXl.0t1XkA8pw9dMXTpOq';
    expect(await verifyPin('rasmuslerdorf', phpHash)).toBe(true);
    expect(await verifyPin('rasmuslerdorg', phpHash)).toBe(false);
  });

  it('returns false instead of throwing on a malformed hash', async () => {
    expect(await verifyPin('1234', 'not-a-hash')).toBe(false);
  });
});

describe('PIN format', () => {
  it.each(['1234', '12345', '123456', '0000'])('accepts %s', (pin) => expect(isValidPinFormat(pin)).toBe(true));
  it.each(['123', '1234567', '12a4', '', ' 1234', '12 34', '١٢٣٤'])('rejects %j', (pin) => expect(isValidPinFormat(pin)).toBe(false));
  it('rejects non-strings', () => {
    expect(isValidPinFormat(1234)).toBe(false);
    expect(isValidPinFormat(null)).toBe(false);
  });
});

describe('PIN uniqueness across active staff', () => {
  let app: TestApp;
  beforeEach(async () => {
    app = await createTestApp();
  });
  afterEach(() => app.cleanup());

  it('reports pin_format before checking uniqueness', async () => {
    expect(await checkNewPin(app.db, '12')).toBe('pin_format');
  });

  it('reports pin_in_use for an active account with that PIN', async () => {
    const id = await app.addStaff({ name: 'Abel', pin: '1111' });
    expect(await checkNewPin(app.db, '1111')).toBe('pin_in_use');
    expect(await findPinOwner(app.db, '1111')).toBe(id);
    expect(await checkNewPin(app.db, '2222')).toBeNull();
  });

  it('lets an account keep its own PIN (excludeStaffId)', async () => {
    const id = await app.addStaff({ name: 'Abel', pin: '1111' });
    expect(await checkNewPin(app.db, '1111', id)).toBeNull();
  });

  it('ignores inactive, deleted and PIN-less accounts', async () => {
    await app.addStaff({ name: 'Off', pin: '1111', active: false });
    await app.addStaff({ name: 'Gone', pin: '1111', deleted: true });
    await app.addStaff({ name: 'None', pin: null });
    expect(await checkNewPin(app.db, '1111')).toBeNull();
  });

  it('matches PINs stored as legacy $2y$ hashes', async () => {
    const b = bcrypt.hashSync('9999', 4);
    await app.addStaff({ name: 'Legacy', hash: `$2y$${b.slice(4)}` });
    expect(await checkNewPin(app.db, '9999')).toBe('pin_in_use');
  });
});
