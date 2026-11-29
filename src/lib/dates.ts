import { DEFAULT_SLOT_DEFS, type Occurrence, type SlotDef } from "@/types";

/* =========================================================================
   SLOT DEFINITIONS & DATE UTILITIES
   Migrated from the original planificador.html.
   ========================================================================= */

/** Default recurring weekly slots (see lib/schedule.ts for versioned layouts). */
export const SLOT_DEFS: SlotDef[] = DEFAULT_SLOT_DEFS;

/** Catalan weekday names indexed by Date.getDay() (0 = Sunday). */
export const DAYNAME_LONG = [
  "Diumenge",
  "Dilluns",
  "Dimarts",
  "Dimecres",
  "Dijous",
  "Divendres",
  "Dissabte",
];

export const MONTHS_CA = [
  "Gener",
  "Febrer",
  "Març",
  "Abril",
  "Maig",
  "Juny",
  "Juliol",
  "Agost",
  "Setembre",
  "Octubre",
  "Novembre",
  "Desembre",
];

export const DAYNAME = ["Dg", "Dl", "Dt", "Dc", "Dj", "Dv", "Ds"];

/** `2026-06` style key for a given date's month. */
export function monthKey(d: Date): string {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
}

/** Local ISO date (YYYY-MM-DD) for a Date. */
export function isoDate(d: Date): string {
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

/** Human-readable month label, e.g. "Juny 2026". */
export function monthLabel(d: Date): string {
  return MONTHS_CA[d.getMonth()] + " " + d.getFullYear();
}

/** First day of the month encoded by a month key. */
export function parseMonthKey(mk: string): Date {
  const [y, m] = mk.split("-").map(Number);
  return new Date(y, m - 1, 1);
}

/** Month key of the month before `d`. */
export function prevMonthKey(d: Date): string {
  const x = new Date(d);
  x.setMonth(x.getMonth() - 1);
  return monthKey(x);
}

/** First day of the month `delta` months away from `month`. */
export function shiftMonth(month: Date, delta: number): Date {
  const d = new Date(month);
  d.setDate(1);
  d.setMonth(d.getMonth() + delta);
  return d;
}

/** All slot occurrences within the month of `d`, in chronological order. */
export function slotsOfMonth(
  d: Date,
  defs: SlotDef[] = SLOT_DEFS,
  locationNames: Record<string, string> = {},
): Occurrence[] {
  const y = d.getFullYear();
  const m = d.getMonth();
  const days = new Date(y, m + 1, 0).getDate();
  const mk = monthKey(d);
  const out: Occurrence[] = [];
  const ordered = sortSlotDefs(defs);
  for (let day = 1; day <= days; day++) {
    const dt = new Date(y, m, day);
    const wd = dt.getDay();
    for (const s of ordered) {
      if (s.day === wd) {
        const week = weekOfMonth(dt);
        out.push({
          key: mk + "_" + s.id + "_" + day,
          slotId: s.id,
          dateNum: day,
          weekday: wd,
          label: s.label,
          time: s.time,
          tag: s.tag,
          locationId: s.locationId,
          location: s.locationId ? locationNames[s.locationId] : undefined,
          dateObj: dt,
          week,
        });
      }
    }
  }
  return out;
}

/** Minutes since midnight of a slot's start time ("09:00–14:00" → 540). */
export function startMinutes(s: Pick<SlotDef, "time">): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(s.time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

/** Minutes since midnight of a slot's end time ("09:00–14:00" → 840). */
export function endMinutes(s: Pick<SlotDef, "time">): number {
  const m = /[–-]\s*(\d{1,2}):(\d{2})\s*$/.exec(s.time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : startMinutes(s);
}

/** Slots ordered by weekday (Monday first), start time, then location. */
export function sortSlotDefs(defs: SlotDef[]): SlotDef[] {
  const dayIdx = (d: number) => (d + 6) % 7;
  return [...defs].sort(
    (a, b) =>
      dayIdx(a.day) - dayIdx(b.day) ||
      startMinutes(a) - startMinutes(b) ||
      (a.locationId ?? "").localeCompare(b.locationId ?? ""),
  );
}

/** 1-based week of the month, ISO style (weeks start on Monday). */
export function weekOfMonth(d: Date): number {
  const firstDow = new Date(d.getFullYear(), d.getMonth(), 1).getDay(); // 0=Sun..6=Sat
  const mondayOffset = firstDow === 0 ? 6 : firstDow - 1; // days before first Monday
  return Math.ceil((d.getDate() + mondayOffset) / 7);
}

/** Parse an ISO date (YYYY-MM-DD) as a local date. */
export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}
