import {
  STATUS_RANK,
  type Database,
  type Occurrence,
  type Person,
  type Status,
} from "@/types";
import {
  endMinutes,
  isoDate,
  monthKey,
  parseMonthKey,
  prevMonthKey,
  startMinutes,
} from "./dates";
import { monthSlots, timeBlocks } from "./schedule";

/* =========================================================================
   ASSIGNMENT ENGINE
   Pure functions operating on a Database snapshot. Migrated and typed from
   the original planificador.html. No global state, no side effects.
   ========================================================================= */

export interface EvalResult {
  ok: boolean;
  /** Hard blocking reasons (rule violations). */
  hard: string[];
  score: number;
  /** Soft notes explaining the score, for the UI. */
  reasons: string[];
}

export interface Suggestion {
  person: Person;
  ev: EvalResult;
}

export function personById(db: Database, id: string): Person | undefined {
  return db.people.find((p) => p.id === id);
}

/** Seated person ids for an occurrence (never undefined). */
export function getSeated(db: Database, occKey: string): string[] {
  return db.plan[occKey] ?? [];
}

/** Whether two people are a preferred pair (going together is intended). */
export function arePreferred(a: Person, b: Person): boolean {
  return (a.pref ?? []).includes(b.id) || (b.pref ?? []).includes(a.id);
}

/** Whether a person is marked OFF for a specific occurrence this month. */
export function isOffMonth(
  db: Database,
  mk: string,
  pid: string,
  slotKey: string,
): boolean {
  return db.monthAvail[mk]?.[pid]?.includes(slotKey) ?? false;
}

/** Whether a date falls inside any of the person's absence ranges. */
export function isAbsent(p: Person, date: Date): boolean {
  const d = isoDate(date);
  return (p.absences ?? []).some((a) => a.from && a.to && d >= a.from && d <= a.to);
}

/**
 * Whether a person is marked OFF at the time of `occ`: on that very turn or on
 * any turn of the same time block (same date, overlapping time — e.g. the
 * same hour at another location). Availability is about time, not place.
 */
export function isOffAt(db: Database, pid: string, occ: Occurrence): boolean {
  const mk = monthKey(occ.dateObj);
  const off = db.monthAvail[mk]?.[pid];
  if (!off?.length) return false;
  if (off.includes(occ.key)) return true;
  const block = timeBlocks(monthSlots(db, occ.dateObj)).find((b) =>
    b.some((o) => o.key === occ.key),
  );
  return block?.some((o) => off.includes(o.key)) ?? false;
}

/** Available for a concrete occurrence (fixed slot + absences + monthly). */
export function available(db: Database, p: Person, occ: Occurrence): boolean {
  if (p.fixedOff?.includes(occ.slotId)) return false;
  if (isAbsent(p, occ.dateObj)) return false;
  if (isOffAt(db, p.id, occ)) return false;
  return true;
}

/** How many times a person is seated in a given month. */
export function countThisMonth(db: Database, mk: string, pid: string): number {
  // Only turns that exist this month count: seats left behind by a layout
  // change, a cancelled day or a removed one-off turn are ignored.
  let n = 0;
  for (const o of monthSlots(db, parseMonthKey(mk))) {
    if (db.plan[o.key]?.includes(pid)) n++;
  }
  return n;
}

/** Month key encoded in an occurrence key (`${monthKey}_${slot}_${day}`). */
export function occMonthKey(occKey: string): string {
  return occKey.slice(0, 7);
}

/** Whether the person's status has a strict (hard) monthly maximum. */
export function hasStrictCap(db: Database, p: Person): boolean {
  return db.settings.statusStrictCap?.[p.status] ?? false;
}

/**
 * Whether seating `p` once more in month `mk` would exceed the strict
 * monthly maximum of their status. Always false when the cap is not strict.
 */
export function strictCapReached(db: Database, p: Person, mk: string): boolean {
  if (!hasStrictCap(db, p)) return false;
  return countThisMonth(db, mk, p.id) >= db.settings.statusTarget[p.status];
}

/** Hard-block text for a reached strict cap. */
export function strictCapReason(db: Database, p: Person): string {
  const max = db.settings.statusTarget[p.status];
  return `Ja ha arribat al màxim de ${max}× al mes`;
}

/** Week numbers (within the month of `d`) where a person is already seated. */
export function assignedWeeks(db: Database, d: Date, pid: string): Set<number> {
  const weeks = new Set<number>();
  for (const o of monthSlots(db, d)) {
    if (getSeated(db, o.key).includes(pid)) weeks.add(o.week);
  }
  return weeks;
}

/**
 * Whether a person is seated in another turn that overlaps `occ` in time on
 * the same day — i.e. at another location at the same time.
 */
export function inSimultaneousTurn(
  db: Database,
  occ: Occurrence,
  pid: string,
): boolean {
  const a0 = startMinutes(occ);
  const a1 = endMinutes(occ);
  return monthSlots(db, occ.dateObj).some(
    (o) =>
      o.key !== occ.key &&
      o.dateNum === occ.dateNum &&
      startMinutes(o) < a1 &&
      a0 < endMinutes(o) &&
      getSeated(db, o.key).includes(pid),
  );
}

/**
 * Whether a person is seated in the turn immediately before or after `occ`.
 * Turns are grouped into chronological time blocks (date + start time), so
 * parallel turns at other locations don't hide the real previous/next turn.
 * Used to forbid back-to-back turns for everyone — including PR.
 */
export function inAdjacentTurn(
  db: Database,
  occ: Occurrence,
  pid: string,
): boolean {
  const occs = monthSlots(db, occ.dateObj);
  const block = (o: Occurrence) => o.dateNum * 10000 + startMinutes(o);
  const blocks = [...new Set(occs.map(block))].sort((x, y) => x - y);
  const i = blocks.indexOf(block(occ));
  if (i < 0) return false;
  const near = new Set([blocks[i - 1], blocks[i + 1]]);
  return occs.some(
    (o) => near.has(block(o)) && getSeated(db, o.key).includes(pid),
  );
}

/** Whether a and b were seated together anywhere in the previous month. */
export function wereTogetherLastMonth(
  db: Database,
  d: Date,
  a: string,
  b: string,
): boolean {
  const occs = monthSlots(db, parseMonthKey(prevMonthKey(d)));
  return occs.some((o) => {
    const s = getSeated(db, o.key);
    return s.includes(a) && s.includes(b);
  });
}

/** Days since a and b were last together this month before `beforeDateNum`. */
export function daysSinceTogether(
  db: Database,
  d: Date,
  a: string,
  b: string,
  beforeDateNum: number,
): number {
  const occs = monthSlots(db, d);
  let best = Infinity;
  for (const o of occs) {
    if (o.dateNum >= beforeDateNum) continue;
    const s = getSeated(db, o.key);
    if (s.includes(a) && s.includes(b)) {
      best = Math.min(best, beforeDateNum - o.dateNum);
    }
  }
  return best;
}

function statusReason(st: Status): string {
  return {
    PR: "PR · màxima prioritat",
    AC: "AC · prioritat mitjana",
    AO: "AO · habitual 1×/mes",
    PN: "PN · poca freqüència",
  }[st];
}

/**
 * Evaluate a candidate for an occurrence given the currently seated ids.
 * Returns hard blocks (rule violations) and a soft preference score.
 */
export function evaluate(
  db: Database,
  cand: Person,
  occ: Occurrence,
  current: string[],
): EvalResult {
  const hard: string[] = [];
  const reasons: string[] = [];
  let score = 0;
  const mk = monthKey(occ.dateObj);
  const { seatsPerSlot, statusPriority, statusTarget } = db.settings;

  if (current.includes(cand.id)) hard.push("Ja és en aquesta assignació");
  if (!available(db, cand, occ)) hard.push("No disponible aquesta data");
  // No back-to-back turns for anyone (even PR), within or across weeks.
  if (inSimultaneousTurn(db, occ, cand.id))
    hard.push("Ja és en un altre lloc a la mateixa hora");
  else if (inAdjacentTurn(db, occ, cand.id)) hard.push("Ja fa el torn del costat");
  // Strict monthly maximum for the status (configurable): suggestions and
  // auto-assign never exceed it; a manual "Assignar igualment" still can.
  if (!current.includes(cand.id) && strictCapReached(db, cand, mk))
    hard.push(strictCapReason(db, cand));

  const seated = current
    .map((id) => personById(db, id))
    .filter((p): p is Person => Boolean(p));

  for (const s of seated) {
    if ((cand.inc ?? []).includes(s.id) || (s.inc ?? []).includes(cand.id)) {
      hard.push("Incompatible amb " + s.nom);
    }
  }

  // PN rule: two PN can't go together.
  if (cand.status === "PN" && seated.some((s) => s.status === "PN")) {
    hard.push("Dos PN no poden anar junts");
  }
  // PN rule: a PN must be accompanied by someone of higher status.
  const seatsLeft = seatsPerSlot - current.length - 1;
  if (cand.status === "PN") {
    const hasSuperior = seated.some(
      (s) => STATUS_RANK[s.status] > STATUS_RANK.PN,
    );
    if (!hasSuperior && seatsLeft <= 0) {
      hard.push("Un PN ha d'anar acompanyat d'algú de status superior");
    }
  }

  if (hard.length) return { ok: false, hard, score: -1, reasons };

  // ---- preference scoring ----
  score += statusPriority[cand.status];
  reasons.push(statusReason(cand.status));

  const used = countThisMonth(db, mk, cand.id);
  const target = statusTarget[cand.status];
  if (used === 0) {
    score += 40;
    reasons.push("Encara no ha sortit aquest mes");
  } else {
    score -= used * 18;
    if (used >= target) {
      score -= 25;
      reasons.push("Ja va " + used + "× aquest mes");
    } else {
      reasons.push("Va " + used + "× aquest mes");
    }
  }

  // Spread people across weeks: avoid the same person the same week (common
  // mid-week) or in consecutive weeks. Weighted by status — a PR is meant to
  // serve often (high target), so the penalty shrinks; an AO (target 1) gets
  // the full penalty. Factor = 1/target: PR≈0.17, AC≈0.33, AO/PN=1.
  const weeks = assignedWeeks(db, occ.dateObj, cand.id);
  const spreadFactor = 1 / statusTarget[cand.status];
  const showWeek = cand.status !== "PR";
  if (weeks.has(occ.week)) {
    score -= 45 * spreadFactor;
    if (showWeek) reasons.push("⚠ Ja surt aquesta setmana");
  } else if (weeks.has(occ.week - 1) || weeks.has(occ.week + 1)) {
    score -= 32 * spreadFactor;
    if (showWeek) reasons.push("⚠ Surt en una setmana seguida");
  }

  // Avoid repeating last month's pairing (especially AO).
  // Preferred partners are exempt — going together is the whole point.
  let repeatPenalty = 0;
  let repeatNote: string | null = null;
  for (const s of seated) {
    if (arePreferred(cand, s)) continue;
    if (wereTogetherLastMonth(db, occ.dateObj, cand.id, s.id)) {
      const w = cand.status === "AO" || s.status === "AO" ? 40 : 18;
      repeatPenalty += w;
      repeatNote = "Va coincidir amb " + s.nom + " el mes passat";
    }
    const dst = daysSinceTogether(db, occ.dateObj, cand.id, s.id, occ.dateNum);
    if (dst < 21) {
      repeatPenalty += 21 - dst;
      if (!repeatNote) repeatNote = "Fa poc que va amb " + s.nom;
    }
  }
  if (repeatPenalty > 0) {
    score -= repeatPenalty;
    if (repeatNote) reasons.push("⚠ " + repeatNote);
  } else if (seated.length) {
    reasons.push("Combinació nova");
  }

  // Preferred partners (e.g. couples) — strongly encourage going together.
  for (const s of seated) {
    if ((cand.pref ?? []).includes(s.id) || (s.pref ?? []).includes(cand.id)) {
      score += 60;
      reasons.push("Prefereix anar amb " + s.nom);
    }
  }

  // Favor covering the required male (baró) if missing.
  const hasMale = seated.some((s) => s.sex === "H");
  if (!hasMale) {
    if (cand.sex === "H") {
      score += 22;
      reasons.push("Aporta el baró necessari");
    } else if (seatsLeft <= 0) {
      return {
        ok: false,
        hard: ["Cal almenys un baró i aquest seria l'últim lloc"],
        score: -1,
        reasons: [],
      };
    }
  }

  return { ok: true, hard: [], score, reasons };
}

/** Validation warnings for a fully/partially seated occurrence. */
export function slotWarnings(db: Database, occ: Occurrence): string[] {
  const seated = getSeated(db, occ.key)
    .map((id) => personById(db, id))
    .filter((p): p is Person => Boolean(p));
  const w: string[] = [];

  if (
    seated.length === db.settings.seatsPerSlot &&
    !seated.some((s) => s.sex === "H")
  ) {
    w.push("Cap baró en aquesta assignació");
  }
  if (seated.filter((s) => s.status === "PN").length >= 2) {
    w.push("Dos PN junts");
  }
  for (const pn of seated.filter((s) => s.status === "PN")) {
    if (!seated.some((s) => STATUS_RANK[s.status] > STATUS_RANK.PN)) {
      w.push(pn.nom + " (PN) sense acompanyant de status superior");
    }
  }
  const mk = monthKey(occ.dateObj);
  for (const s of seated) {
    if (!hasStrictCap(db, s)) continue;
    const max = db.settings.statusTarget[s.status];
    const used = countThisMonth(db, mk, s.id);
    if (used > max) w.push(`${s.nom} supera el màxim estricte (${used}/${max})`);
  }
  for (let i = 0; i < seated.length; i++) {
    for (let j = i + 1; j < seated.length; j++) {
      const a = seated[i];
      const b = seated[j];
      if ((a.inc ?? []).includes(b.id)) {
        w.push(a.nom + " i " + b.nom + " són incompatibles");
      }
    }
  }
  return [...new Set(w)];
}

export interface SeatFlag {
  text: string;
  severity: "danger" | "warning";
}

/**
 * Per-person issues for a seated person in a specific occurrence — used to
 * surface inline signals on their chip (rule breaks vs soft warnings).
 */
export function seatFlags(
  db: Database,
  occ: Occurrence,
  pid: string,
): SeatFlag[] {
  const person = personById(db, pid);
  if (!person) return [];
  const flags: SeatFlag[] = [];

  if (isAbsent(person, occ.dateObj)) {
    flags.push({ text: "Absent aquesta data", severity: "danger" });
  }
  if (inSimultaneousTurn(db, occ, pid)) {
    flags.push({ text: "En un altre lloc a la mateixa hora", severity: "danger" });
  }

  const others = getSeated(db, occ.key)
    .filter((id) => id !== pid)
    .map((id) => personById(db, id))
    .filter((p): p is Person => Boolean(p));

  for (const o of others) {
    if ((person.inc ?? []).includes(o.id) || (o.inc ?? []).includes(person.id)) {
      flags.push({ text: "Incompatible amb " + o.nom, severity: "danger" });
    }
  }
  if (person.status === "PN") {
    if (others.some((o) => o.status === "PN")) {
      flags.push({ text: "Dos PN junts", severity: "danger" });
    }
    if (!others.some((o) => STATUS_RANK[o.status] > STATUS_RANK.PN)) {
      flags.push({ text: "PN sense status superior", severity: "danger" });
    }
  }

  const mk = monthKey(occ.dateObj);
  const used = countThisMonth(db, mk, pid);
  const target = db.settings.statusTarget[person.status];
  if (used > target) {
    flags.push(
      hasStrictCap(db, person)
        ? { text: `Supera el màxim: ${used}× aquest mes (màxim ${target})`, severity: "danger" }
        : { text: `Va ${used}× aquest mes (objectiu ${target})`, severity: "warning" },
    );
  }

  // Week-spread signals (same week / consecutive weeks). Skipped for PR, who
  // are expected to serve often — only flagged for lower-target germans.
  if (person.status !== "PR") {
    const weekCounts = new Map<number, number>();
    for (const o of monthSlots(db, occ.dateObj)) {
      if (getSeated(db, o.key).includes(pid)) {
        weekCounts.set(o.week, (weekCounts.get(o.week) ?? 0) + 1);
      }
    }
    const sameWeek = weekCounts.get(occ.week) ?? 0;
    if (sameWeek >= 2) {
      flags.push({
        text: `Surt ${sameWeek}× aquesta setmana`,
        severity: "warning",
      });
    }
    if (weekCounts.has(occ.week - 1) || weekCounts.has(occ.week + 1)) {
      flags.push({ text: "Surt en setmanes seguides", severity: "warning" });
    }
  }

  for (const o of others) {
    // Preferred partners going together is intended — never flag it.
    if (arePreferred(person, o)) continue;
    if (wereTogetherLastMonth(db, occ.dateObj, pid, o.id)) {
      flags.push({
        text: "Repeteix amb " + o.nom + " (mes passat)",
        severity: "warning",
      });
    } else if (daysSinceTogether(db, occ.dateObj, pid, o.id, occ.dateNum) < 21) {
      flags.push({ text: "Fa poc amb " + o.nom, severity: "warning" });
    }
  }

  return flags;
}

/** Whether `p` is a preferred partner (e.g. spouse) of anyone in `seated`. */
export function isPartnerOfSeated(db: Database, p: Person, seated: string[]): boolean {
  return seated.some((id) => {
    const s = personById(db, id);
    return !!s && arePreferred(s, p);
  });
}

/**
 * Whether `p` has a preferred partner, not seated in `occ`, who could do this
 * turn (available, not in an adjacent or simultaneous turn).
 */
function partnerFreeFor(
  db: Database,
  p: Person,
  occ: Occurrence,
  current: string[],
): boolean {
  return (p.pref ?? []).some((id) => {
    if (current.includes(id)) return false;
    const partner = personById(db, id);
    return (
      !!partner &&
      available(db, partner, occ) &&
      !inAdjacentTurn(db, occ, id) &&
      !inSimultaneousTurn(db, occ, id)
    );
  });
}

/**
 * Ranked, valid candidate suggestions for an occurrence's open seat. The
 * preferred partner of someone already seated always comes first: couples
 * are meant to go together.
 */
export function suggestionsFor(db: Database, occ: Occurrence): Suggestion[] {
  const current = getSeated(db, occ.key);
  return db.people
    .filter((p) => !current.includes(p.id))
    .map((p) => ({ person: p, ev: evaluate(db, p, occ, current) }))
    .filter((x) => x.ev.ok)
    .sort(
      (a, b) =>
        Number(isPartnerOfSeated(db, b.person, current)) -
          Number(isPartnerOfSeated(db, a.person, current)) ||
        b.ev.score - a.ev.score,
    );
}

/**
 * Greedy auto-assignment for a whole month. Returns a NEW plan map; does not
 * mutate the input. Fills every occurrence up to SEATS_PER_SLOT, prioritizing
 * the required male (baró).
 */
export function autoAssignMonth(
  db: Database,
  month: Date,
): Database["plan"] {
  const occs = monthSlots(db, month);
  const seatsPerSlot = db.settings.seatsPerSlot;
  const plan: Database["plan"] = { ...db.plan };
  for (const o of occs) plan[o.key] = [...(plan[o.key] ?? [])];

  // Working db reflects in-progress seats so evaluate sees them.
  const working: Database = { ...db, plan };

  for (const occ of occs) {
    let guard = 0;
    while (plan[occ.key].length < seatsPerSlot && guard < 30) {
      guard++;
      const current = plan[occ.key];
      const seatsLeft = seatsPerSlot - current.length;
      const hasMale = current
        .map((id) => personById(db, id))
        .some((s) => s?.sex === "H");

      let cands = db.people
        .filter((p) => !current.includes(p.id))
        .map((p) => ({ person: p, ev: evaluate(working, p, occ, current) }))
        .filter((x) => x.ev.ok);

      // Last seat with no male yet → males only.
      if (seatsLeft === 1 && !hasMale) {
        cands = cands.filter((x) => x.person.sex === "H");
      }
      // No male yet → strongly prefer males.
      if (!hasMale) {
        cands.sort(
          (a, b) =>
            Number(b.person.sex === "H") - Number(a.person.sex === "H") ||
            b.ev.score - a.ev.score,
        );
      } else {
        cands.sort((a, b) => b.ev.score - a.ev.score);
      }

      if (!cands.length) break;
      // Couples go together: once someone is seated, their preferred partner
      // takes the next seat whenever every hard rule allows it (availability,
      // adjacent turn, incompatibilities, baró, strict maximum). Soft
      // penalties — monthly target, same/consecutive week — don't separate
      // them; only a strict maximum can.
      const partner = cands.find((c) => isPartnerOfSeated(db, c.person, current));
      if (partner) {
        plan[occ.key].push(partner.person.id);
        continue;
      }
      // Don't send half of a couple alone when it can be avoided: someone
      // whose partner can't join this turn (unavailable, or no seat left for
      // both) is only picked if nobody else fits. Otherwise they'd go alone
      // here and, through the back-to-back rule, often block the next turn
      // they could have done together.
      const splits = (p: Person) =>
        (p.pref ?? []).length > 0 &&
        !(seatsLeft >= 2 && partnerFreeFor(working, p, occ, current));
      const keep = cands.filter((c) => !splits(c.person));
      if (keep.length) cands = keep;
      plan[occ.key].push(cands[0].person.id);
    }
  }

  return plan;
}
