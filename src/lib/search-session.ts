/**
 * The asking side of the search, free of React so it can be tested with fake timers: it waits until typing pauses,
 * aborts the request a newer query replaces, and only ever reports about the latest query.
 */
import type { ApiResult } from './api/types';
import { failureMessage } from './error-messages';
import { isSearchable, normalizeQuery, SEARCH_DEBOUNCE_MS, type SearchResponse } from './search';

export type SearchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; found: SearchResponse }
  | { status: 'error'; message: string };

export interface SearchSession {
  /** The text in the box changed. */
  query(raw: string): void;
  cancel(): void;
}

export function createSearchSession(options: {
  fetch: (query: string, signal: AbortSignal) => Promise<ApiResult<SearchResponse>>;
  onState: (state: SearchState) => void;
}): SearchSession {
  let current = '';
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let request: AbortController | null = null;

  function cancel(): void {
    generation++;
    current = '';
    if (timer !== null) clearTimeout(timer);
    timer = null;
    request?.abort();
    request = null;
  }

  async function ask(query: string, mine: number): Promise<void> {
    request = new AbortController();
    const result = await options.fetch(query, request.signal);
    if (mine !== generation) return;
    if (result.ok) return options.onState({ status: 'done', found: result });
    current = ''; // typing the same text again asks again
    options.onState({ status: 'error', message: failureMessage(result) });
  }

  return {
    query(raw) {
      const next = normalizeQuery(raw);
      if (next !== '' && next === current) return;
      cancel();
      if (!isSearchable(next)) return options.onState({ status: 'idle' });
      current = next;
      const mine = generation;
      options.onState({ status: 'loading' });
      timer = setTimeout(() => {
        timer = null;
        void ask(next, mine);
      }, SEARCH_DEBOUNCE_MS);
    },
    cancel,
  };
}
