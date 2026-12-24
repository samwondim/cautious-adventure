import { callLegacy, cookieFrom, loginCall, type LegacyResult, type TestApp } from './app';
import type { StaffRole } from '../../src/db/schema';

export interface Person {
  id: number;
  cookie: string;
}

/** Create an account and log it in. */
export async function addAndLogin(app: TestApp, name: string, role: StaffRole, pin = '1234'): Promise<Person> {
  const id = await app.addStaff({ name, pin, role });
  return { id, cookie: cookieFrom((await loginCall(name, pin)).setCookie) };
}

export const post = (endpoint: string, who: Person | null, body: unknown): Promise<LegacyResult> =>
  callLegacy(endpoint, { method: 'POST', cookie: who?.cookie ?? null, body });

export const get = (endpoint: string, who: Person | null, query?: string): Promise<LegacyResult> =>
  callLegacy(endpoint, { method: 'GET', cookie: who?.cookie ?? null, query });

export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]), Buffer.alloc(32, 1), Buffer.from([0xff, 0xd9])]);
export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 2)]);
export const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBP'), Buffer.alloc(32, 3)]);
export const GIF = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(32, 4)]);
