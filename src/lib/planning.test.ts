import { describe, expect, it } from "vitest";
import type { Database, Person } from "@/types";
import { defaultSettings, SEATS_PER_SLOT } from "@/types";
import { slotsOfMonth } from "./dates";
import { makeSlot, monthSlots, timeBlocks } from "./schedule";
import {
  autoAssignMonth,
  available,
  countThisMonth,
  evaluate,
  seatFlags,
  slotWarnings,
  suggestionsFor,
} from "./planning";

function person(id: string, over: Partial<Person> = {}): Person {
  return {
    id,
    nom: id,
    sex: "H",
    status: "AO",
    fixedOff: [],
    inc: [],
    pref: [],
    absences: [],
    ...over,
  };
}

function db(people: Person[], plan: Database["plan"] = {}): Database {
  return { people, monthAvail: {}, plan, settings: defaultSettings() };
}

/** June 2026: a Tuesday (slots ma-mt, ta-mt) falls on the 2nd. */
const MONTH = new Date(2026, 5, 1);
const occ = slotsOfMonth(MONTH).find((o) => o.slotId === "ma-mt")!;

describe("slotsOfMonth", () => {
  it("emits the four weekly slots across the month", () => {
    const occs = slotsOfMonth(MONTH);
    expect(occs.length).toBeGreaterThan(0);
    expect(new Set(occs.map((o) => o.slotId))).toEqual(
      new Set(["ma-mt", "ta-mt", "di-vn", "ma-ds"]),
    );
    // Tuesday slots must land on a Tuesday (weekday 2).
    expect(occs.filter((o) => o.slotId === "ma-mt").every((o) => o.weekday === 2)).toBe(true);
  });
});

describe("evaluate — hard rules", () => {
  it("blocks two PN together", () => {
    const a = person("a", { status: "PN" });
    const b = person("b", { status: "PN" });
    const d = db([a, b]);
    expect(evaluate(d, b, occ, ["a"]).hard).toContain("Dos PN no poden anar junts");
  });

  it("blocks incompatible pairs symmetrically", () => {
    const a = person("a");
    const b = person("b", { inc: ["a"] });
    const d = db([a, b]);
    expect(evaluate(d, a, occ, ["b"]).ok).toBe(false);
  });

  it("blocks people unavailable on a fixed slot", () => {
    const a = person("a", { fixedOff: ["ma-mt"] });
    expect(evaluate(db([a]), a, occ, []).hard).toContain("No disponible aquesta data");
  });

  it("blocks people inside an absence range (and not outside it)", () => {
    const iso = (d: Date) =>
      d.getFullYear() +
      "-" +
      String(d.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getDate()).padStart(2, "0");
    const day = iso(occ.dateObj);
    const absent = person("a", { absences: [{ from: day, to: day }] });
    expect(evaluate(db([absent]), absent, occ, []).ok).toBe(false);
    const free = person("b", {
      absences: [{ from: "2020-01-01", to: "2020-01-02" }],
    });
    expect(evaluate(db([free]), free, occ, []).ok).toBe(true);
  });

  it("requires a baró on the last empty seat", () => {
    const women = [person("w1", { sex: "D" }), person("w2", { sex: "D" }), person("w3", { sex: "D" })];
    const d = db(women);
    const res = evaluate(d, women[2], occ, ["w1", "w2"]);
    expect(res.ok).toBe(false);
  });
});

describe("preferred partners", () => {
  it("scores higher when a preferred partner is already seated", () => {
    const a = person("a", { pref: ["b"] });
    const b = person("b", { pref: ["a"] });
    const c = person("c");
    const withPartner = evaluate(db([a, b, c]), a, occ, ["b"]);
    const withStranger = evaluate(db([a, b, c]), a, occ, ["c"]);
    expect(withPartner.score).toBeGreaterThan(withStranger.score);
    expect(withPartner.reasons.some((r) => r.includes("Prefereix"))).toBe(true);
  });
});

describe("seatFlags — preferred partners", () => {
  // Same pair seated together this month and last month.
  const prevOcc = slotsOfMonth(new Date(2026, 4, 1)).find(
    (o) => o.slotId === "ma-mt",
  )!;
  const plan = { [occ.key]: ["a", "b"], [prevOcc.key]: ["a", "b"] };

  it("does NOT flag a repeated pairing when they are a preferred pair", () => {
    const a = person("a", { pref: ["b"] });
    const b = person("b", { pref: ["a"] });
    const flags = seatFlags(db([a, b], plan), occ, "a");
    expect(flags.some((f) => f.text.includes("Repeteix"))).toBe(false);
  });

  it("still flags a repeated pairing for non-preferred people", () => {
    const a = person("a");
    const b = person("b");
    const flags = seatFlags(db([a, b], plan), occ, "a");
    expect(flags.some((f) => f.text.includes("Repeteix"))).toBe(true);
  });
});

describe("week spacing", () => {
  const tuesdays = slotsOfMonth(MONTH).filter((o) => o.slotId === "ma-mt");
  const w1 = tuesdays[0];
  const w2 = tuesdays[1]; // the following week
  // Same week but NOT an adjacent turn (Tuesday morning vs Saturday morning).
  const dsSameWeek = slotsOfMonth(MONTH).find(
    (o) => o.slotId === "ma-ds" && o.week === w1.week,
  )!;

  it("penalizes appearing again in the same week (non-adjacent turns)", () => {
    const x = person("x");
    const ev = evaluate(db([x], { [dsSameWeek.key]: ["x"] }), x, w1, []);
    expect(ev.reasons.some((r) => r.includes("aquesta setmana"))).toBe(true);
  });

  it("flags a consecutive week lower than a fresh one", () => {
    const x = person("x");
    const plan = { [w1.key]: ["x"] };
    const consecutive = evaluate(db([x], plan), x, w2, []);
    expect(consecutive.reasons.some((r) => r.includes("seguida"))).toBe(true);
  });

  it("seatFlags warns about consecutive weeks", () => {
    const x = person("x");
    const plan = { [w1.key]: ["x"], [w2.key]: ["x"] };
    const flags = seatFlags(db([x], plan), w2, "x");
    expect(flags.some((f) => f.text.includes("setmanes seguides"))).toBe(true);
  });

  it("is status-aware: nags AO but not PR about consecutive weeks", () => {
    const pr = person("p", { status: "PR" });
    const ao = person("a", { status: "AO" });
    const evPR = evaluate(db([pr], { [w1.key]: ["p"] }), pr, w2, []);
    const evAO = evaluate(db([ao], { [w1.key]: ["a"] }), ao, w2, []);
    expect(evPR.reasons.some((r) => r.includes("seguida"))).toBe(false);
    expect(evAO.reasons.some((r) => r.includes("seguida"))).toBe(true);
    // And the PR's seated chip is not flagged for it.
    const prPlan = { [w1.key]: ["p"], [w2.key]: ["p"] };
    expect(
      seatFlags(db([pr], prPlan), w2, "p").some((f) =>
        f.text.includes("setmanes seguides"),
      ),
    ).toBe(false);
  });
});

describe("back-to-back turns", () => {
  const occs = slotsOfMonth(MONTH);

  it("blocks a person from the immediately adjacent turn (even PR)", () => {
    const x = person("x", { status: "PR" });
    const ev = evaluate(db([x], { [occs[0].key]: ["x"] }), x, occs[1], []);
    expect(ev.ok).toBe(false);
    expect(ev.hard.some((h) => h.includes("torn"))).toBe(true);
  });

  it("allows a non-adjacent turn", () => {
    const x = person("x");
    const ev = evaluate(db([x], { [occs[0].key]: ["x"] }), x, occs[2], []);
    expect(ev.hard.some((h) => h.includes("torn"))).toBe(false);
  });
});

describe("suggestionsFor", () => {
  it("ranks PR above AO by priority", () => {
    const pr = person("pr", { status: "PR" });
    const ao = person("ao", { status: "AO" });
    const ranked = suggestionsFor(db([pr, ao]), occ);
    expect(ranked[0].person.id).toBe("pr");
  });
});

describe("autoAssignMonth", () => {
  it("never seats more than the max and always includes a baró when full", () => {
    const people = [
      person("m1", { sex: "H", status: "PR" }),
      person("m2", { sex: "H", status: "AC" }),
      person("f1", { sex: "D", status: "PR" }),
      person("f2", { sex: "D", status: "AC" }),
      person("f3", { sex: "D", status: "AO" }),
      person("m3", { sex: "H", status: "AO" }),
    ];
    const plan = autoAssignMonth(db(people), MONTH);
    const result = db(people, plan);
    for (const o of slotsOfMonth(MONTH)) {
      const seated = plan[o.key] ?? [];
      expect(seated.length).toBeLessThanOrEqual(SEATS_PER_SLOT);
      // No warnings means every filled slot respects the baró + status rules.
      if (seated.length === SEATS_PER_SLOT) {
        expect(slotWarnings(result, o)).toEqual([]);
      }
    }
  });
});

describe("strict monthly maximum per status", () => {
  const occs = slotsOfMonth(MONTH);
  /** AO target is 1 by default; seat x once, far from the tested turn. */
  const planOnce = (): Database["plan"] => ({ [occs[0].key]: ["x"] });

  it("is only a soft penalty when not strict", () => {
    const x = person("x");
    const ev = evaluate(db([x], planOnce()), x, occs[5], []);
    expect(ev.ok).toBe(true);
  });

  it("blocks suggestions once the maximum is reached", () => {
    const x = person("x");
    const d = db([x], planOnce());
    d.settings.statusStrictCap.AO = true;
    const ev = evaluate(d, x, occs[5], []);
    expect(ev.ok).toBe(false);
    expect(ev.hard.some((h) => h.includes("màxim"))).toBe(true);
    expect(suggestionsFor(d, occs[5]).some((s) => s.person.id === "x")).toBe(false);
  });

  it("only applies to the statuses that enable it", () => {
    const x = person("x", { status: "AC" }); // AC target 3, not strict
    const d = db([x], planOnce());
    d.settings.statusStrictCap.AO = true;
    expect(evaluate(d, x, occs[5], []).hard.some((h) => h.includes("màxim"))).toBe(false);
  });

  it("a manual override over the maximum is flagged as a warning", () => {
    const x = person("x");
    // Seated twice (manually forced) with a strict maximum of 1.
    const d = db([x], { [occs[0].key]: ["x"], [occs[5].key]: ["x"] });
    expect(slotWarnings(d, occs[5])).toEqual([]); // not strict: no slot warning
    d.settings.statusStrictCap.AO = true;
    expect(slotWarnings(d, occs[5])).toContain("x supera el màxim estricte (2/1)");
    expect(seatFlags(d, occs[5], "x").some((f) => f.severity === "danger")).toBe(true);
  });

  it("auto-assign never exceeds a strict maximum", () => {
    const people = [
      person("m1", { sex: "H", status: "PR" }),
      person("m2", { sex: "H", status: "AO" }),
      person("f1", { sex: "D", status: "AO" }),
      person("f2", { sex: "D", status: "AO" }),
      person("m3", { sex: "H", status: "AO" }),
    ];
    const d = db(people);
    d.settings.statusStrictCap.AO = true;
    const plan = autoAssignMonth(d, MONTH);
    for (const p of people.filter((p) => p.status === "AO")) {
      const n = Object.values(plan).filter((s) => s.includes(p.id)).length;
      expect(n).toBeLessThanOrEqual(1);
    }
  });
});

describe("parallel turns at different locations", () => {
  /** Two places at the same Tuesday-morning time, plus an afternoon turn. */
  function parallelDb(people: Person[], plan: Database["plan"] = {}): Database {
    const d = db(people, plan);
    d.settings.locations = [
      { id: "A", name: "Plaça" },
      { id: "B", name: "Estació" },
    ];
    d.settings.weeklySchedules = [
      {
        from: "",
        slots: [
          makeSlot("mA", 2, "09:00", "12:00", "A"),
          makeSlot("mB", 2, "09:00", "12:00", "B"),
          makeSlot("tA", 2, "16:00", "19:00", "A"),
        ],
      },
    ];
    return d;
  }
  const [mA, mB, tA] = monthSlots(parallelDb([]), MONTH);

  it("emits one occurrence per location with its name", () => {
    expect([mA.slotId, mB.slotId, tA.slotId]).toEqual(["mA", "mB", "tA"]);
    expect(mA.location).toBe("Plaça");
    expect(mB.location).toBe("Estació");
    expect(mA.dateNum).toBe(mB.dateNum);
  });

  it("blocks the same person at two places at the same time", () => {
    const x = person("x", { status: "PR" });
    const d = parallelDb([x], { [mA.key]: ["x"] });
    const ev = evaluate(d, x, mB, []);
    expect(ev.ok).toBe(false);
    expect(ev.hard).toContain("Ja és en un altre lloc a la mateixa hora");
    // A manual double booking is flagged on the seat.
    const both = parallelDb([x], { [mA.key]: ["x"], [mB.key]: ["x"] });
    expect(seatFlags(both, mA, "x").some((f) => f.severity === "danger")).toBe(true);
  });

  it("parallel turns don't hide the real back-to-back turn", () => {
    const x = person("x", { status: "PR" });
    // Seated at place B in the morning; the afternoon at A is the next turn.
    const d = parallelDb([x], { [mB.key]: ["x"] });
    expect(evaluate(d, x, tA, []).hard).toContain("Ja fa el torn del costat");
  });
});

describe("month exceptions: one-off turns and cancelled days", () => {
  const base = slotsOfMonth(MONTH);

  it("adds a one-off turn on its date, in chronological order", () => {
    const d = db([]);
    d.settings.dateSlots = [{ id: "xfira", date: "2026-06-03", time: "10:00–13:00", note: "Fira" }];
    const occs = monthSlots(d, MONTH);
    const extra = occs.find((o) => o.slotId === "xfira")!;
    expect(occs).toHaveLength(base.length + 1);
    expect(extra.special).toBe(true);
    expect(extra.weekday).toBe(3); // Wednesday
    expect(extra.key).toBe("2026-06_xfira_3");
    // Wednesday the 3rd sits between Tuesday the 2nd and Friday the 5th.
    const i = occs.indexOf(extra);
    expect(occs[i - 1].dateNum).toBe(2);
    expect(occs[i + 1].dateNum).toBeGreaterThan(3);
  });

  it("removes a cancelled weekly turn only on that date", () => {
    const d = db([]);
    d.settings.cancelledOccurrences = [base[0].key];
    const occs = monthSlots(d, MONTH);
    expect(occs).toHaveLength(base.length - 1);
    expect(occs.some((o) => o.key === base[0].key)).toBe(false);
    expect(occs.some((o) => o.slotId === base[0].slotId)).toBe(true);
  });

  it("monthly count ignores seats of turns that no longer exist", () => {
    const x = person("x");
    const d = db([x], { [base[0].key]: ["x"], [base[2].key]: ["x"] });
    expect(countThisMonth(d, "2026-06", "x")).toBe(2);
    d.settings.cancelledOccurrences = [base[0].key];
    expect(countThisMonth(d, "2026-06", "x")).toBe(1);
  });
});

describe("availability is per time block, not per location", () => {
  function twoPlaces(people: Person[]): Database {
    const d = db(people);
    d.settings.weeklySchedules = [
      {
        from: "",
        slots: [
          makeSlot("mA", 2, "09:00", "12:00", "A"),
          makeSlot("mB", 2, "10:00", "13:00", "B"), // overlaps mA
          makeSlot("tA", 2, "16:00", "19:00", "A"),
        ],
      },
    ];
    return d;
  }

  it("groups overlapping turns of the same date into one block", () => {
    const occs = monthSlots(twoPlaces([]), MONTH);
    const blocks = timeBlocks(occs.filter((o) => o.dateNum === 2));
    expect(blocks.map((b) => b.map((o) => o.slotId))).toEqual([["mA", "mB"], ["tA"]]);
  });

  it("marking off one turn makes the person unavailable at the same time elsewhere", () => {
    const x = person("x");
    const d = twoPlaces([x]);
    const [mA, mB, tA] = monthSlots(d, MONTH);
    d.monthAvail = { "2026-06": { x: [mA.key] } };
    expect(available(d, x, mA)).toBe(false);
    expect(available(d, x, mB)).toBe(false);
    expect(available(d, x, tA)).toBe(true);
  });
});

describe("couples (preferred partners) go together", () => {
  const P = (id: string, sex: "H" | "D", status: Person["status"], pref: string[] = []) =>
    person(id, { sex, status, pref });
  const people = () => [
    P("xavi", "H", "PR", ["rosa"]), P("rosa", "D", "PR", ["xavi"]),
    P("joan", "H", "AO", ["marta"]), P("marta", "D", "AO", ["joan"]),
    P("pr1", "H", "PR"), P("pr2", "D", "PR"), P("ac1", "H", "AC"), P("ac2", "D", "AC"),
    P("ao1", "H", "AO"), P("ao2", "D", "AO"), P("ao3", "D", "AO"), P("ao4", "H", "AO"),
  ];
  const split = (plan: Database["plan"], a: string, b: string) =>
    Object.values(plan).filter((s) => s.includes(a) !== s.includes(b)).length;

  it("auto-assign never splits a couple when both can go", () => {
    const plan = autoAssignMonth(db(people()), MONTH);
    expect(split(plan, "xavi", "rosa")).toBe(0);
    expect(split(plan, "joan", "marta")).toBe(0);
    expect(Object.values(plan).some((s) => s.includes("joan") && s.includes("marta"))).toBe(true);
  });

  it("goes alone only when the partner can't", () => {
    const ps = people();
    ps.find((p) => p.id === "marta")!.fixedOff = ["ma-ds"];
    const plan = autoAssignMonth(db(ps), MONTH);
    for (const [k, s] of Object.entries(plan)) {
      if (s.includes("joan") !== s.includes("marta")) expect(k).toContain("_ma-ds_");
    }
  });

  it("a strict maximum still wins over going together", () => {
    const d = db(people());
    d.settings.statusStrictCap.AO = true;
    const plan = autoAssignMonth(d, MONTH);
    const n = (id: string) => Object.values(plan).filter((s) => s.includes(id)).length;
    expect(n("joan")).toBeLessThanOrEqual(1);
    expect(n("marta")).toBeLessThanOrEqual(1);
  });

  it("suggestions put the partner of someone seated first", () => {
    const ps = people();
    const d = db(ps, { [occ.key]: ["joan"] });
    expect(suggestionsFor(d, occ)[0].person.id).toBe("marta");
  });
});
