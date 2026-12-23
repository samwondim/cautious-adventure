/**
 * The topics of the live updates (PORT_PLAN.md 22.2). Shared by the server and the screens. Each has a version
 * number in the `change_counters` table, bumped by the triggers of migration 0001 on the tables behind it.
 */
export const LIVE_TOPICS = ['orders', 'requests', 'menu', 'staff', 'settings'] as const;
export type LiveTopic = (typeof LIVE_TOPICS)[number];

/** The data of a `versions` event: the current number of every topic the stream subscribed to. */
export type TopicVersions = Partial<Record<LiveTopic, number>>;
