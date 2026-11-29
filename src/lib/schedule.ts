import type {
  Database,
  DateSlot,
  Location,
  Occurrence,
  Settings,
  SlotDef,
  WeeklySchedule,
} from "@/types";
import { DEFAULT_SLOT_DEFS } from "@/types";
import {
  DAYNAME_LONG,
  monthKey,
  parseISODate,
  shiftMonth,
  slotsOfMonth,
  endMinutes,
  sortSlotDefs,
  startMinutes,
  weekOfMonth,
} from "./dates";

/* =========================================================================
   VERSIONED WEEKLY SCHEDULE
   The weekly slot layout is stored as versions, each effective from a month.
   A month always uses the latest version whose `from` is ≤ that month, so a
   new layout only changes months from its start onwards: past months keep
   the structure (and plan keys) they were planned with.
   ========================================================================= */

/** Month key of the month after the current one — when new layouts start. */
export function nextMonthKey(today: Date = new Date()): string {
  return monthKey(shiftMonth(today, 1));
}

/** Versions sorted by `from`, ascending ("" — since the beginning — first). */
export function sortSchedules(schedules: WeeklySchedule[]): WeeklySchedule[] {
  return [...schedules].sort((a, b) => a.from.localeCompare(b.from));
}

/** The version in effect for a month key (undefined if none applies). */
export function scheduleFor(
  schedules: WeeklySchedule[],
  mk: string,
): WeeklySchedule | undefined {
  let found: WeeklySchedule | undefined;
  for (const s of sortSchedules(schedules)) {
    if (s.from <= mk) found = s;
  }
  return found;
}

/** Slot definitions in effect for a month key. */
export function slotDefsFor(schedules: WeeklySchedule[], mk: string): SlotDef[] {
  return scheduleFor(schedules, mk)?.slots ?? DEFAULT_SLOT_DEFS;
}

/** Occurrences of the month of `d`, using the layout in effect that month. */
export function monthSlots(db: Pick<Database, "settings">, d: Date): Occurrence[] {
  const mk = monthKey(d);
  const names = locationNames(db.settings);
  const cancelled = new Set(db.settings.cancelledOccurrences ?? []);
  const weekly = slotsOfMonth(
    d,
    slotDefsFor(db.settings.weeklySchedules, mk),
    names,
  ).filter((o) => !cancelled.has(o.key));
  const oneOffs = (db.settings.dateSlots ?? [])
    .filter((s) => s.date.startsWith(mk + "-"))
    .map((s) => dateSlotOccurrence(s, names));
  if (!oneOffs.length) return weekly;
  return [...weekly, ...oneOffs].sort(
    (a, b) =>
      a.dateNum - b.dateNum ||
      startMinutes(a) - startMinutes(b) ||
      (a.locationId ?? "").localeCompare(b.locationId ?? ""),
  );
}

/** Weekly-layout occurrences of a month that were cancelled on their date. */
export function cancelledSlots(db: Pick<Database, "settings">, d: Date): Occurrence[] {
  const mk = monthKey(d);
  const cancelled = new Set(db.settings.cancelledOccurrences ?? []);
  return slotsOfMonth(
    d,
    slotDefsFor(db.settings.weeklySchedules, mk),
    locationNames(db.settings),
  ).filter((o) => cancelled.has(o.key));
}

/** Concrete occurrence of a one-off turn. */
export function dateSlotOccurrence(
  s: DateSlot,
  names: Record<string, string> = {},
): Occurrence {
  const dt = parseISODate(s.date);
  const wd = dt.getDay();
  return {
    key: monthKey(dt) + "_" + s.id + "_" + dt.getDate(),
    slotId: s.id,
    dateNum: dt.getDate(),
    weekday: wd,
    label: DAYNAME_LONG[wd],
    time: s.time,
    tag: startMinutes(s) < 14 * 60 ? "matí" : "tarda",
    locationId: s.locationId,
    location: s.locationId ? names[s.locationId] : undefined,
    special: true,
    note: s.note,
    dateObj: dt,
    week: weekOfMonth(dt),
  };
}

/** id → name of every configured location. */
export function locationNames(settings: Pick<Settings, "locations">): Record<string, string> {
  return Object.fromEntries((settings.locations ?? []).map((l) => [l.id, l.name]));
}

/** Whether any layout version (history included) uses a location. */
export function locationInUse(schedules: WeeklySchedule[], id: string): boolean {
  return schedules.some((s) => s.slots.some((slot) => slot.locationId === id));
}

/** Locations sorted by name, for pickers. */
export function sortLocations(locations: Location[]): Location[] {
  return [...locations].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Schedule a new layout starting at `from`. Versions starting at or after
 * `from` are replaced; earlier versions — the history — are left untouched.
 * If the new layout equals the one already in effect just before `from`, no
 * version is added (the change is effectively cancelled).
 */
export function scheduleLayout(
  schedules: WeeklySchedule[],
  from: string,
  slots: SlotDef[],
): WeeklySchedule[] {
  const kept = sortSchedules(schedules).filter((s) => s.from < from);
  const previous = kept[kept.length - 1];
  if (previous && sameLayout(previous.slots, slots)) return kept;
  return [...kept, { from, slots: sortSlotDefs(slots) }];
}

/** Drop every version starting at or after `from` (cancel a pending change). */
export function cancelFrom(
  schedules: WeeklySchedule[],
  from: string,
): WeeklySchedule[] {
  const kept = sortSchedules(schedules).filter((s) => s.from < from);
  return kept.length ? kept : sortSchedules(schedules).slice(0, 1);
}

/** Whether two layouts describe the same slots (ignoring order). */
export function sameLayout(a: SlotDef[], b: SlotDef[]): boolean {
  const norm = (xs: SlotDef[]) =>
    JSON.stringify(
      sortSlotDefs(xs).map((s) => [s.id, s.day, s.label, s.time, s.tag, s.locationId ?? ""]),
    );
  return norm(a) === norm(b);
}

/**
 * Every distinct slot across the layout in effect now and any scheduled one,
 * deduplicated by id (latest definition wins). Used where a person's fixed
 * unavailability is edited, so upcoming slots can be blocked in advance.
 */
export function relevantSlotDefs(
  schedules: WeeklySchedule[],
  today: Date = new Date(),
): SlotDef[] {
  const current = monthKey(today);
  const byId = new Map<string, SlotDef>();
  const sorted = sortSchedules(schedules);
  for (const s of sorted) {
    if (s.from > current || s === scheduleFor(sorted, current)) {
      for (const slot of s.slots) byId.set(slot.id, slot);
    }
  }
  return sortSlotDefs([...byId.values()]);
}

/** Short weekday name ("Dt", "Dv"…) for tags. */
const DAY_SHORT = ["Dg", "Dl", "Dt", "Dc", "Dj", "Dv", "Ds"];

/** Compact slot label, e.g. "Dt matí" or "Dt matí · Plaça Major". */
export function slotTag(s: SlotDef, names: Record<string, string> = {}): string {
  const loc = s.locationId ? names[s.locationId] : undefined;
  return `${DAY_SHORT[s.day]} ${s.tag}${loc ? ` · ${loc}` : ""}`;
}

/** Build a slot from its editable parts, deriving label and tag. */
export function makeSlot(
  id: string,
  day: number,
  start: string,
  end: string,
  locationId?: string,
): SlotDef {
  const hour = Number(start.split(":")[0]);
  return {
    id,
    day,
    label: DAYNAME_LONG[day],
    time: `${start}–${end}`,
    tag: hour < 14 ? "matí" : "tarda",
    ...(locationId ? { locationId } : {}),
  };
}

/** Split a slot's "HH:MM–HH:MM" time into its start and end. */
export function splitTime(s: SlotDef): [string, string] {
  const [a = "", b = ""] = s.time.split(/[–-]/);
  return [a.trim(), b.trim()];
}

/**
 * Group a month's occurrences into time blocks: turns on the same date whose
 * times overlap (e.g. the same hour at different locations). Availability is
 * about the person's time, so a block is marked available/unavailable as a
 * whole. Blocks are returned in chronological order.
 */
export function timeBlocks(occs: Occurrence[]): Occurrence[][] {
  const sorted = [...occs].sort(
    (a, b) => a.dateNum - b.dateNum || startMinutes(a) - startMinutes(b),
  );
  const blocks: Occurrence[][] = [];
  let cur: Occurrence[] = [];
  let curEnd = -1;
  for (const o of sorted) {
    const prev = cur[0];
    if (prev && prev.dateNum === o.dateNum && startMinutes(o) < curEnd) {
      cur.push(o);
      curEnd = Math.max(curEnd, endMinutes(o));
    } else {
      if (cur.length) blocks.push(cur);
      cur = [o];
      curEnd = endMinutes(o);
    }
  }
  if (cur.length) blocks.push(cur);
  return blocks;
}
