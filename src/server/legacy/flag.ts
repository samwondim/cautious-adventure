import { z } from 'zod';

/** A yes/no the legacy pages send as a boolean, `0`/`1` or `'0'`/`'1'`. */
export const flag = z.union([z.boolean(), z.literal(0), z.literal(1), z.literal('0'), z.literal('1')]).transform((v) => v === true || v === 1 || v === '1');
