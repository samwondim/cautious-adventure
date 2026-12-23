/**
 * Whether one screen read has to run again after a live `versions` event (PORT_PLAN.md 23.8). Free of React so it can
 * be tested on its own; `usePolled` keeps one per read.
 *
 * The followed `/api/v1` reads answer the version numbers they saw, read on the server before the data. So a read only
 * has to run again when the stream reports a number that differs from them. Without that, the stream's first event
 * would find nothing seen and read everything a second time just after the screen opened.
 *
 * - An event before the first read has been delivered is held: the read decides when it lands. It reads again only
 *   when the event is newer than what the read saw.
 * - A read that carries no numbers (an older server) leaves the gate unsure, and an event then always reads again, as
 *   before.
 *
 * An event compares with `!==`, so a database restored to older numbers still refetches. A read compares with `>`,
 *   because a read is never older than an event it was started after; that keeps a busy table from looping.
 */
import type { LiveTopic, TopicVersions } from './topics';

export interface VersionGate {
  /** A good answer was delivered with these `versions`. True: an event already said there is newer data, read again. */
  read(versions: unknown): boolean;
  /** The stream sent these numbers and one of the topics moved. True: the data is out of date, read again. */
  event(versions: TopicVersions): boolean;
}

export function createVersionGate(topics: readonly LiveTopic[]): VersionGate {
  /** What the last delivered read saw; null when it said nothing or nothing was delivered yet. */
  let known: TopicVersions | null = null;
  let delivered = false;
  let last: TopicVersions | null = null;
  /** An event arrived before the first read was delivered. */
  let held = false;

  function parse(versions: unknown): TopicVersions | null {
    if (typeof versions !== 'object' || versions === null) return null;
    const out: TopicVersions = {};
    for (const t of topics) {
      const v = (versions as Record<string, unknown>)[t];
      if (typeof v !== 'number' || !Number.isFinite(v)) return null;
      out[t] = v;
    }
    return out;
  }

  /** The topics both sides know. A topic the stream does not carry for this role is not compared. */
  const shared = (a: TopicVersions, b: TopicVersions) => topics.filter((t) => a[t] !== undefined && b[t] !== undefined);

  return {
    read(versions) {
      delivered = true;
      known = parse(versions);
      const wasHeld = held;
      held = false;
      if (!last) return false;
      if (!known) return wasHeld;
      const seen = known;
      return shared(last, seen).some((t) => last![t]! > seen[t]!);
    },
    event(versions) {
      last = { ...versions };
      if (!delivered) {
        held = true;
        return false;
      }
      if (!known) return true;
      const seen = known;
      return shared(versions, seen).some((t) => versions[t] !== seen[t]);
    },
  };
}
