/**
 * Work built ahead of its module, kept in the codebase but hidden until that module ships.
 *
 * schedule: schedules belong to Module 2 (brief §7). Hidden by product decision E-1 (2026-12-09).
 * The backend, seed sessions and components stay for Module 2 to reuse, but while this is false no
 * screen shows a schedule, sample availability or "spots left", and the schedule queries don't run.
 */
export const FEATURES = { schedule: false } as const;
