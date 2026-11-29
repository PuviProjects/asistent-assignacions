/* =========================================================================
   DOMAIN MODEL
   ========================================================================= */

/** Status / appointment of a brother or sister. Ordered by hierarchy. */
export type Status = "PR" | "AC" | "AO" | "PN";

/** Biological sex marker used by the assignment rules (baró requirement). */
export type Sex = "H" | "D";

/** Identifier of a recurring weekly slot definition (e.g. "ma-mt"). */
export type SlotId = string;

export interface Person {
  id: string;
  /** Full name. */
  nom: string;
  sex: Sex;
  status: Status;
  /** Slot definitions this person can never take (fixed unavailability). */
  fixedOff: SlotId[];
  /** Ids of people this person must never be paired with. */
  inc: string[];
  /** Ids of people this person should preferably go with (e.g. couples). */
  pref: string[];
  /** Date ranges (e.g. holidays) during which the person is unavailable. */
  absences: AbsenceRange[];
}

/** An inclusive date range during which a person is unavailable. */
export interface AbsenceRange {
  /** ISO date, YYYY-MM-DD. */
  from: string;
  /** ISO date, YYYY-MM-DD. */
  to: string;
}

/** A place where the stand is set up (e.g. a square or a station). */
export interface Location {
  id: string;
  name: string;
  /** Optional address or notes. */
  address?: string;
}

/** A one-off turn on a specific date (on top of the weekly layout). */
export interface DateSlot {
  id: string;
  /** ISO date, YYYY-MM-DD. */
  date: string;
  /** Human-readable time range, e.g. "10:00–13:00". */
  time: string;
  locationId?: string;
  /** Optional short note, e.g. "Fira de Sant Jordi". */
  note?: string;
}

/** A recurring weekly slot definition. */
export interface SlotDef {
  id: SlotId;
  /** Where it takes place. Several slots may share a time at different places. */
  locationId?: string;
  /** Day of week, 0 = Sunday … 6 = Saturday (matches Date.getDay). */
  day: number;
  label: string;
  /** Human-readable time range, e.g. "09:00–14:00". */
  time: string;
  /** Period tag. */
  tag: "matí" | "tarda";
}

/** Tunable planning parameters, editable from the Configuració view. */
export interface Settings {
  /** Seats (people) per assignment occurrence. */
  seatsPerSlot: number;
  /** Weight per status when ranking candidates (higher = more preferred). */
  statusPriority: Record<Status, number>;
  /** Orientative assignments per month, per status. */
  statusTarget: Record<Status, number>;
  /**
   * Per status: when true, `statusTarget` is a hard monthly maximum — nobody
   * of that status can be assigned beyond it (not even manually). When false
   * it stays orientative (score penalty + warning).
   */
  statusStrictCap: Record<Status, boolean>;
  /**
   * Versioned weekly slot layouts. Each version applies from its `from` month
   * until the next version starts, so changing the layout never rewrites the
   * structure of past (or current) months. Sorted by `from`, ascending.
   */
  weeklySchedules: WeeklySchedule[];
  /** Places available to the weekly layout. */
  locations: Location[];
  /** One-off turns on specific dates. */
  dateSlots: DateSlot[];
  /** Keys of weekly-layout occurrences cancelled on their date. */
  cancelledOccurrences: string[];
}

/** A weekly slot layout effective from a given month onwards. */
export interface WeeklySchedule {
  /** First month (`YYYY-MM`) it applies to. "" = since the beginning. */
  from: string;
  slots: SlotDef[];
}

/** Persisted application state. */
export interface Database {
  people: Person[];
  /** monthAvail[monthKey][personId] = slotKeys the person is OFF. */
  monthAvail: Record<string, Record<string, string[]>>;
  /** plan[occurrenceKey] = seated person ids (max settings.seatsPerSlot). */
  plan: Record<string, string[]>;
  /** Tunable planning parameters. */
  settings: Settings;
}

/** A concrete occurrence of a slot on a specific date of a month. */
export interface Occurrence {
  /** Unique key: `${monthKey}_${slotId}_${dateNum}`. */
  key: string;
  slotId: SlotId;
  /** Day of month, 1-based. */
  dateNum: number;
  /** Day of week, 0 = Sunday … 6 = Saturday. */
  weekday: number;
  label: string;
  time: string;
  tag: SlotDef["tag"];
  /** Location of the slot, if any. */
  locationId?: string;
  /** Location name, resolved for display. */
  location?: string;
  /** True for a one-off turn on a specific date. */
  special?: boolean;
  /** Note of a one-off turn. */
  note?: string;
  dateObj: Date;
  /** 1-based week of the month. */
  week: number;
}

/** Default seats per occurrence (used when settings are unset). */
export const SEATS_PER_SLOT = 3;

/** Allowed range for the configurable seats-per-assignment. */
export const SEATS_MIN = 1;
export const SEATS_MAX = 6;

/** Ordered statuses, from most to least senior — for config UIs. */
export const STATUS_ORDER: Status[] = ["PR", "AC", "AO", "PN"];

/* ---------- Display metadata ---------- */

export const STATUS_LABEL: Record<Status, string> = {
  PR: "Precursor Regular",
  AC: "Precursor Auxiliar Continu",
  AO: "Altres Ovelles",
  PN: "Publicador No Batejat",
};

/** Hierarchy rank — higher means more senior (used by the PN rule). */
export const STATUS_RANK: Record<Status, number> = {
  PR: 4,
  AC: 3,
  AO: 2,
  PN: 1,
};

/** Weight when suggesting candidates. */
export const STATUS_PRIORITY: Record<Status, number> = {
  PR: 100,
  AC: 55,
  AO: 30,
  PN: 8,
};

/** Orientative assignments per month. */
export const STATUS_TARGET: Record<Status, number> = {
  PR: 6,
  AC: 3,
  AO: 1,
  PN: 1,
};

/** Default weekly slot layout. `day` matches Date.getDay() (0 = Sunday). */
export const DEFAULT_SLOT_DEFS: SlotDef[] = [
  { id: "ma-mt", day: 2, label: "Dimarts", time: "09:00–14:00", tag: "matí" },
  { id: "ta-mt", day: 2, label: "Dimarts", time: "16:00–20:00", tag: "tarda" },
  { id: "di-vn", day: 5, label: "Divendres", time: "17:30–20:00", tag: "tarda" },
  { id: "ma-ds", day: 6, label: "Dissabte", time: "09:00–13:00", tag: "matí" },
];

/** Factory defaults for the tunable planning parameters. */
export function defaultSettings(): Settings {
  return {
    seatsPerSlot: SEATS_PER_SLOT,
    statusPriority: { ...STATUS_PRIORITY },
    statusTarget: { ...STATUS_TARGET },
    statusStrictCap: { PR: false, AC: false, AO: false, PN: false },
    weeklySchedules: [
      { from: "", slots: DEFAULT_SLOT_DEFS.map((s) => ({ ...s })) },
    ],
    locations: [],
    dateSlots: [],
    cancelledOccurrences: [],
  };
}

export const SEX_LABEL: Record<Sex, string> = {
  H: "Home",
  D: "Dona",
};
