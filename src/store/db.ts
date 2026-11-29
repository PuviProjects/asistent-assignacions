import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  defaultSettings,
  type Database,
  type Person,
  type Settings,
  type DateSlot,
  type Location,
  type SlotDef,
} from "@/types";
import { monthKey } from "@/lib/dates";
import {
  autoAssignMonth,
  occMonthKey,
  personById,
  strictCapReached,
} from "@/lib/planning";
import {
  cancelFrom,
  locationInUse,
  nextMonthKey,
  scheduleLayout,
  sortSchedules,
} from "@/lib/schedule";
import { seed, uid } from "@/lib/seed";

/* =========================================================================
   APPLICATION STORE (Zustand + localStorage persistence)
   Holds the Database and all mutating actions. The assignment engine in
   lib/planning.ts stays pure; the store wires it to persisted state.
   ========================================================================= */

/** Editable fields of a person (everything except the id). */
export type PersonInput = Pick<
  Person,
  "nom" | "sex" | "status" | "fixedOff" | "inc" | "pref" | "absences"
>;

interface DbStore extends Database {
  /* ---- people ---- */
  addPerson: (input: PersonInput) => void;
  updatePerson: (id: string, input: PersonInput) => void;
  removePerson: (id: string) => void;

  /* ---- monthly availability ---- */
  toggleOffMonth: (mk: string, pid: string, slotKey: string) => void;
  /**
   * Mark a person off (or available again) for several turns at once — a
   * time block. Off if `off` is true, otherwise all keys are cleared.
   */
  setOffMonth: (mk: string, pid: string, slotKeys: string[], off: boolean) => void;

  /* ---- planning ---- */
  /** Seat someone. Returns false if refused (full, already there, strict cap). */
  seatPerson: (occKey: string, pid: string) => boolean;
  unseatPerson: (occKey: string, pid: string) => void;
  /** Move a seated person to another slot, or swap with the target person. */
  moveSeat: (
    from: { occKey: string; pid: string },
    to: { occKey: string; pid?: string },
  ) => boolean;
  clearMonth: (mk: string) => void;
  runAutoAssign: (month: Date) => void;

  /* ---- settings ---- */
  updateSettings: (patch: Partial<Settings>) => void;
  /**
   * Change seats-per-assignment. When reducing, any occurrence holding more
   * people than the new capacity is truncated (the last-added overflow is
   * dropped) so stored plans never exceed — and never invisibly count past —
   * the visible capacity.
   */
  setSeatsPerSlot: (n: number) => void;
  /**
   * Schedule a new weekly layout starting at `from` (default: next month).
   * Layouts of earlier months are never modified; any version starting at or
   * after `from` (e.g. a pending change) is replaced.
   */
  scheduleWeeklyLayout: (slots: SlotDef[], from?: string) => void;
  /** Cancel the layout change scheduled for next month (if any). */
  cancelScheduledLayout: () => void;

  /* ---- one-off turns & cancelled days ---- */
  addDateSlot: (input: Omit<DateSlot, "id">) => void;
  /** Remove a one-off turn and the seats assigned to it. */
  removeDateSlot: (id: string) => void;
  /** Cancel a weekly-layout turn on its date (its seats are cleared). */
  cancelOccurrence: (occKey: string) => void;
  /** Bring back a cancelled weekly-layout turn (empty). */
  restoreOccurrence: (occKey: string) => void;

  /* ---- locations ---- */
  addLocation: (input: Omit<Location, "id">) => void;
  updateLocation: (id: string, input: Omit<Location, "id">) => void;
  /** Remove a location. Refused (returns false) while any layout uses it. */
  removeLocation: (id: string) => boolean;

  /* ---- whole-db ---- */
  exportDatabase: () => Database;
  importDatabase: (db: Database) => void;
  resetToSeed: () => void;
}

export const useDb = create<DbStore>()(
  persist(
    (set, get) => ({
      ...seed(),

      addPerson: (input) =>
        set((state) => {
          const np: Person = { id: uid(), ...input };
          const people = state.people.map((p) => {
            const patch: Partial<Person> = {};
            if (input.inc.includes(p.id))
              patch.inc = [...new Set([...p.inc, np.id])];
            if (input.pref.includes(p.id))
              patch.pref = [...new Set([...p.pref, np.id])];
            return Object.keys(patch).length ? { ...p, ...patch } : p;
          });
          return { people: [...people, np] };
        }),

      updatePerson: (id, input) =>
        set((state) => ({
          people: state.people.map((p) => {
            if (p.id === id) return { ...p, ...input };
            // Keep the incompatibility and preference relations symmetric.
            const inc = p.inc.filter((x) => x !== id);
            if (input.inc.includes(p.id)) inc.push(id);
            const pref = p.pref.filter((x) => x !== id);
            if (input.pref.includes(p.id)) pref.push(id);
            return { ...p, inc, pref };
          }),
        })),

      removePerson: (id) =>
        set((state) => ({
          people: state.people
            .filter((p) => p.id !== id)
            .map((p) => ({
              ...p,
              inc: p.inc.filter((x) => x !== id),
              pref: p.pref.filter((x) => x !== id),
            })),
          plan: Object.fromEntries(
            Object.entries(state.plan).map(([k, v]) => [
              k,
              v.filter((x) => x !== id),
            ]),
          ),
        })),

      toggleOffMonth: (mk, pid, slotKey) =>
        set((state) => {
          const arr = [...(state.monthAvail[mk]?.[pid] ?? [])];
          const i = arr.indexOf(slotKey);
          if (i >= 0) arr.splice(i, 1);
          else arr.push(slotKey);
          return {
            monthAvail: {
              ...state.monthAvail,
              [mk]: { ...(state.monthAvail[mk] ?? {}), [pid]: arr },
            },
          };
        }),

      setOffMonth: (mk, pid, slotKeys, off) =>
        set((state) => {
          const cur = state.monthAvail[mk]?.[pid] ?? [];
          const arr = off
            ? [...new Set([...cur, ...slotKeys])]
            : cur.filter((k) => !slotKeys.includes(k));
          return {
            monthAvail: {
              ...state.monthAvail,
              [mk]: { ...(state.monthAvail[mk] ?? {}), [pid]: arr },
            },
          };
        }),

      seatPerson: (occKey, pid) => {
        const state = get();
        const cur = state.plan[occKey] ?? [];
        if (cur.length >= state.settings.seatsPerSlot || cur.includes(pid))
          return false;
        const person = personById(state, pid);
        // A strict monthly maximum can't be overridden, not even manually.
        if (person && strictCapReached(state, person, occMonthKey(occKey)))
          return false;
        set({ plan: { ...state.plan, [occKey]: [...cur, pid] } });
        return true;
      },

      unseatPerson: (occKey, pid) =>
        set((state) => ({
          plan: {
            ...state.plan,
            [occKey]: (state.plan[occKey] ?? []).filter((x) => x !== pid),
          },
        })),

      moveSeat: (from, to) => {
        const state = get();
        if (from.occKey === to.occKey) return false;
        const source = [...(state.plan[from.occKey] ?? [])];
        const target = [...(state.plan[to.occKey] ?? [])];
        if (!source.includes(from.pid)) return false;
        if (target.includes(from.pid)) return false;
        if (to.pid && source.includes(to.pid)) return false;
        // Moving within a month keeps everyone's monthly count; across months
        // the person arriving must not exceed a strict monthly maximum.
        const fromMk = occMonthKey(from.occKey);
        const toMk = occMonthKey(to.occKey);
        if (fromMk !== toMk) {
          const mover = personById(state, from.pid);
          if (mover && strictCapReached(state, mover, toMk)) return false;
          const other = to.pid ? personById(state, to.pid) : undefined;
          if (other && strictCapReached(state, other, fromMk)) return false;
        }
        if (to.pid) {
          // Swap the two people across slots.
          if (!target.includes(to.pid)) return false;
          source[source.indexOf(from.pid)] = to.pid;
          target[target.indexOf(to.pid)] = from.pid;
        } else {
          // Move into a free seat.
          if (target.length >= state.settings.seatsPerSlot) return false;
          source.splice(source.indexOf(from.pid), 1);
          target.push(from.pid);
        }
        set({
          plan: { ...state.plan, [from.occKey]: source, [to.occKey]: target },
        });
        return true;
      },

      clearMonth: (mk) =>
        set((state) => {
          const plan = { ...state.plan };
          for (const k in plan) if (k.startsWith(mk)) delete plan[k];
          return { plan };
        }),

      runAutoAssign: (month) =>
        set((state) => ({
          plan: autoAssignMonth(
            {
              people: state.people,
              monthAvail: state.monthAvail,
              plan: state.plan,
              settings: state.settings,
            },
            month,
          ),
        })),

      updateSettings: (patch) =>
        set((state) => ({ settings: { ...state.settings, ...patch } })),

      setSeatsPerSlot: (n) =>
        set((state) => {
          const plan: Database["plan"] = {};
          for (const k in state.plan) {
            const arr = state.plan[k];
            plan[k] = arr.length > n ? arr.slice(0, n) : arr;
          }
          return { settings: { ...state.settings, seatsPerSlot: n }, plan };
        }),

      scheduleWeeklyLayout: (slots, from) =>
        set((state) => ({
          settings: {
            ...state.settings,
            weeklySchedules: scheduleLayout(
              state.settings.weeklySchedules,
              from ?? nextMonthKey(),
              slots,
            ),
          },
        })),

      cancelScheduledLayout: () =>
        set((state) => ({
          settings: {
            ...state.settings,
            weeklySchedules: cancelFrom(
              state.settings.weeklySchedules,
              nextMonthKey(),
            ),
          },
        })),

      addDateSlot: (input) =>
        set((state) => ({
          settings: {
            ...state.settings,
            dateSlots: [
              ...state.settings.dateSlots,
              { id: "x" + uid().slice(1), ...input },
            ],
          },
        })),

      removeDateSlot: (id) =>
        set((state) => {
          const plan = { ...state.plan };
          for (const k in plan) if (k.split("_")[1] === id) delete plan[k];
          return {
            plan,
            settings: {
              ...state.settings,
              dateSlots: state.settings.dateSlots.filter((s) => s.id !== id),
            },
          };
        }),

      cancelOccurrence: (occKey) =>
        set((state) => {
          const plan = { ...state.plan };
          delete plan[occKey];
          return {
            plan,
            settings: {
              ...state.settings,
              cancelledOccurrences: [
                ...new Set([...state.settings.cancelledOccurrences, occKey]),
              ],
            },
          };
        }),

      restoreOccurrence: (occKey) =>
        set((state) => ({
          settings: {
            ...state.settings,
            cancelledOccurrences: state.settings.cancelledOccurrences.filter(
              (k) => k !== occKey,
            ),
          },
        })),

      addLocation: (input) =>
        set((state) => ({
          settings: {
            ...state.settings,
            locations: [...state.settings.locations, { id: "l" + uid().slice(1), ...input }],
          },
        })),

      updateLocation: (id, input) =>
        set((state) => ({
          settings: {
            ...state.settings,
            locations: state.settings.locations.map((l) =>
              l.id === id ? { ...l, ...input } : l,
            ),
          },
        })),

      removeLocation: (id) => {
        const { settings } = get();
        if (
          locationInUse(settings.weeklySchedules, id) ||
          settings.dateSlots.some((s) => s.locationId === id)
        )
          return false;
        set({
          settings: {
            ...settings,
            locations: settings.locations.filter((l) => l.id !== id),
          },
        });
        return true;
      },

      exportDatabase: () => {
        const { people, monthAvail, plan, settings } = get();
        return { people, monthAvail, plan, settings };
      },

      importDatabase: (db) =>
        set({
          people: (db.people ?? []).map(normalizePerson),
          monthAvail: db.monthAvail ?? {},
          plan: db.plan ?? {},
          settings: normalizeSettings(db.settings),
        }),

      resetToSeed: () => set(seed()),
    }),
    {
      name: "planif-store",
      version: 8,
      // Persist only the data, never the action functions.
      partialize: (state): Database => ({
        people: state.people,
        monthAvail: state.monthAvail,
        plan: state.plan,
        settings: state.settings,
      }),
      // Backfill fields added in later versions on older persisted data.
      migrate: (persisted) => {
        const db = persisted as Partial<Database>;
        return {
          people: (db.people ?? []).map(normalizePerson),
          monthAvail: db.monthAvail ?? {},
          plan: db.plan ?? {},
          settings: normalizeSettings(db.settings),
        } as Database;
      },
    },
  ),
);

/** Merge (possibly partial/absent) settings with the factory defaults. */
function normalizeSettings(s: Partial<Settings> | undefined): Settings {
  const d = defaultSettings();
  return {
    seatsPerSlot: s?.seatsPerSlot ?? d.seatsPerSlot,
    statusPriority: { ...d.statusPriority, ...s?.statusPriority },
    statusTarget: { ...d.statusTarget, ...s?.statusTarget },
    statusStrictCap: { ...d.statusStrictCap, ...s?.statusStrictCap },
    locations: s?.locations ?? d.locations,
    dateSlots: s?.dateSlots ?? d.dateSlots,
    cancelledOccurrences: s?.cancelledOccurrences ?? d.cancelledOccurrences,
    // Data from before versioned layouts was planned with the default layout,
    // so it becomes the "since the beginning" version.
    weeklySchedules: s?.weeklySchedules?.length
      ? sortSchedules(s.weeklySchedules)
      : d.weeklySchedules,
  };
}

/** Ensure a person has all array fields (defensive for imports/migrations). */
function normalizePerson(p: Person): Person {
  return {
    ...p,
    fixedOff: p.fixedOff ?? [],
    inc: p.inc ?? [],
    pref: p.pref ?? [],
    absences: p.absences ?? [],
  };
}

/** Convenience: current month key for "today". */
export function currentMonthKey(): string {
  return monthKey(new Date());
}
