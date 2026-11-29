import { describe, expect, it } from "vitest";
import { DEFAULT_SLOT_DEFS, defaultSettings, type SlotDef } from "@/types";
import {
  cancelFrom,
  makeSlot,
  monthSlots,
  nextMonthKey,
  relevantSlotDefs,
  scheduleLayout,
  slotDefsFor,
} from "./schedule";

const NEW_LAYOUT: SlotDef[] = [
  makeSlot("dl-mt", 1, "10:00", "12:00"),
  DEFAULT_SLOT_DEFS[3],
];

describe("versioned weekly schedule", () => {
  it("nextMonthKey rolls over the year", () => {
    expect(nextMonthKey(new Date(2026, 10, 29))).toBe("2026-12");
    expect(nextMonthKey(new Date(2026, 11, 3))).toBe("2027-01");
  });

  it("a new layout only applies from its start month", () => {
    const base = defaultSettings().weeklySchedules;
    const scheds = scheduleLayout(base, "2026-12", NEW_LAYOUT);
    expect(scheds).toHaveLength(2);
    // History and current month keep the old layout.
    expect(slotDefsFor(scheds, "2026-06")).toEqual(DEFAULT_SLOT_DEFS);
    expect(slotDefsFor(scheds, "2026-11")).toEqual(DEFAULT_SLOT_DEFS);
    // From the start month onwards, the new one.
    expect(slotDefsFor(scheds, "2026-12").map((s) => s.id)).toEqual([
      "dl-mt",
      "ma-ds",
    ]);
    expect(slotDefsFor(scheds, "2027-05").map((s) => s.id)).toEqual([
      "dl-mt",
      "ma-ds",
    ]);
  });

  it("occurrences of past months are unchanged by a later layout", () => {
    const settings = defaultSettings();
    const before = monthSlots({ settings }, new Date(2026, 10, 1)).map((o) => o.key);
    settings.weeklySchedules = scheduleLayout(
      settings.weeklySchedules,
      "2026-12",
      NEW_LAYOUT,
    );
    const after = monthSlots({ settings }, new Date(2026, 10, 1)).map((o) => o.key);
    expect(after).toEqual(before);
    const dec = monthSlots({ settings }, new Date(2026, 11, 1));
    expect(new Set(dec.map((o) => o.weekday))).toEqual(new Set([1, 6]));
  });

  it("rescheduling the same month replaces the pending version", () => {
    const base = defaultSettings().weeklySchedules;
    const once = scheduleLayout(base, "2026-12", NEW_LAYOUT);
    const twice = scheduleLayout(once, "2026-12", [DEFAULT_SLOT_DEFS[0]]);
    expect(twice).toHaveLength(2);
    expect(slotDefsFor(twice, "2026-12").map((s) => s.id)).toEqual(["ma-mt"]);
  });

  it("scheduling the layout already in effect drops the pending change", () => {
    const base = defaultSettings().weeklySchedules;
    const once = scheduleLayout(base, "2026-12", NEW_LAYOUT);
    expect(scheduleLayout(once, "2026-12", DEFAULT_SLOT_DEFS)).toHaveLength(1);
  });

  it("applying from the current month replaces a pending change and keeps history", () => {
    const base = defaultSettings().weeklySchedules;
    const pending = scheduleLayout(base, "2026-12", [DEFAULT_SLOT_DEFS[0]]);
    const now = scheduleLayout(pending, "2026-11", NEW_LAYOUT);
    expect(now.map((s) => s.from)).toEqual(["", "2026-11"]);
    expect(slotDefsFor(now, "2026-10")).toEqual(DEFAULT_SLOT_DEFS);
    expect(slotDefsFor(now, "2026-11").map((s) => s.id)).toEqual(["dl-mt", "ma-ds"]);
    expect(slotDefsFor(now, "2026-12").map((s) => s.id)).toEqual(["dl-mt", "ma-ds"]);
  });

  it("cancelFrom keeps the history", () => {
    const base = defaultSettings().weeklySchedules;
    const a = scheduleLayout(base, "2026-09", NEW_LAYOUT);
    const b = scheduleLayout(a, "2026-12", [DEFAULT_SLOT_DEFS[0]]);
    const c = cancelFrom(b, "2026-12");
    expect(c.map((s) => s.from)).toEqual(["", "2026-09"]);
  });

  it("relevantSlotDefs includes current and scheduled slots", () => {
    const base = defaultSettings().weeklySchedules;
    const scheds = scheduleLayout(base, "2026-12", NEW_LAYOUT);
    const ids = relevantSlotDefs(scheds, new Date(2026, 10, 29)).map((s) => s.id);
    expect(ids).toContain("dl-mt");
    expect(ids).toContain("ma-mt");
  });
});
