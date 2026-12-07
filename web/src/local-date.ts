/**
 * The local calendar date.
 *
 * `toISOString` is UTC: west of Greenwich it names yesterday for part of the evening,
 * and east of it names yesterday for the first hour after midnight. The Commons
 * description wants the date the uploader sees on their own clock.
 */

/** The local date as `YYYY-MM-DD`. */
export function localIsoDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
