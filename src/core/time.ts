// The clinic runs on US Central time; events are stored in UTC.
export const TZ_OFFSET_MIN = -360; // CST, the demo day is in December

export function ct(iso: string): Date {
  return new Date(Date.parse(iso) + TZ_OFFSET_MIN * 60000);
}
export function hhmm(iso: string): string {
  const d = ct(iso);
  let h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${m} ${ap}`;
}
export function dateLabel(iso: string): string {
  const d = ct(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}
/** "2026-12-15", "09:30" in Central -> UTC ISO */
export function atCT(day: string, time: string): string {
  return new Date(Date.parse(`${day}T${time}:00Z`) - TZ_OFFSET_MIN * 60000).toISOString();
}
export function addMin(iso: string, min: number): string {
  return new Date(Date.parse(iso) + min * 60000).toISOString();
}
export function addDays(iso: string, days: number): string {
  return addMin(iso, days * 1440);
}
