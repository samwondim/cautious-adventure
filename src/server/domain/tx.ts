import type { Db } from '../../db/client';

/** What the domain code needs from a database handle. Both the `Db` and a transaction satisfy it. */
export type Executor = Pick<Db, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;
