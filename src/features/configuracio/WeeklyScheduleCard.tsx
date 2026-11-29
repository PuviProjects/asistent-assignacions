import { useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  History,
  Pencil,
  Plus,
  Trash2,
  Undo2,
} from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/toast";
import {
  DAYNAME_LONG,
  monthKey,
  monthLabel,
  parseMonthKey,
  shiftMonth,
  sortSlotDefs,
} from "@/lib/dates";
import {
  locationNames,
  makeSlot,
  nextMonthKey,
  sameLayout,
  scheduleFor,
  sortLocations,
  sortSchedules,
  splitTime,
} from "@/lib/schedule";
import { uid } from "@/lib/seed";
import { useDb } from "@/store/db";
import type { SlotDef } from "@/types";

/** Weekdays in display order (Monday first), as Date.getDay() values. */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];

/** An editable slot row. `origDay` keeps the id stable unless the day changes. */
interface DraftRow {
  key: string;
  id: string | null;
  origDay: number | null;
  /** Id used if this row becomes a new slot (new row, or moved to another day). */
  newId: string;
  day: number;
  start: string;
  end: string;
  /** "" = no location. */
  locationId: string;
}

function newSlotId(): string {
  return "s" + uid().slice(1);
}

function toDraft(slots: SlotDef[]): DraftRow[] {
  return sortSlotDefs(slots).map((s) => {
    const [start, end] = splitTime(s);
    return {
      key: s.id,
      id: s.id,
      origDay: s.day,
      newId: newSlotId(),
      day: s.day,
      start,
      end,
      locationId: s.locationId ?? "",
    };
  });
}

/**
 * Rows → slots. A row keeps its id while it stays on the same weekday, so
 * people's fixed unavailability for that slot keeps applying; moving it to
 * another day makes it a new slot.
 */
function fromDraft(rows: DraftRow[]): SlotDef[] {
  return rows.map((r) =>
    makeSlot(
      r.id && r.day === r.origDay ? r.id : r.newId,
      r.day,
      r.start,
      r.end,
      r.locationId || undefined,
    ),
  );
}

function rowError(r: DraftRow, rows: DraftRow[]): string | null {
  if (!r.start || !r.end) return "Indica l'hora d'inici i de fi";
  if (r.start >= r.end) return "L'hora de fi ha de ser posterior a la d'inici";
  const dup = rows.find(
    (o) =>
      o !== r && o.day === r.day && o.start === r.start && o.locationId === r.locationId,
  );
  if (dup)
    return r.locationId
      ? "Ja hi ha un torn aquest dia a la mateixa hora en aquest lloc"
      : "Ja hi ha un torn aquest dia a la mateixa hora (tria un lloc diferent per fer-ne un altre)";
  return null;
}

/** Read-only list of a layout's slots, grouped by weekday. */
function LayoutSummary({
  slots,
  names,
}: {
  slots: SlotDef[];
  names: Record<string, string>;
}) {
  const byDay = WEEKDAYS.map((d) => ({
    day: d,
    slots: sortSlotDefs(slots).filter((s) => s.day === d),
  })).filter((g) => g.slots.length);
  if (!byDay.length)
    return <p className="text-[13px] text-text-subtle">Cap torn configurat.</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {byDay.map((g) => (
        <div
          key={g.day}
          className="rounded-md border border-border bg-surface-2/60 px-3 py-2"
        >
          <div className="text-[12px] font-semibold">{DAYNAME_LONG[g.day]}</div>
          <div className="mt-1 flex flex-col gap-0.5">
            {g.slots.map((s) => (
              <span key={s.id} className="text-[12px] text-text-muted tabular-nums">
                {s.time} <span className="text-text-subtle">· {s.tag}</span>
                {s.locationId && (
                  <span className="text-text"> · {names[s.locationId] ?? "Lloc eliminat"}</span>
                )}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

const TIME_INPUT = cn(
  "h-9 w-[6.5rem] rounded-md bg-surface border border-border-strong px-2.5",
  "text-sm text-text tabular-nums outline-none transition-colors",
  "hover:border-text-subtle focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30",
);

export function WeeklyScheduleCard() {
  const schedules = useDb((s) => s.settings.weeklySchedules);
  const locations = useDb((s) => s.settings.locations);
  const names = locationNames({ locations });
  const sortedLocations = sortLocations(locations);
  const plan = useDb((s) => s.plan);
  const scheduleWeeklyLayout = useDb((s) => s.scheduleWeeklyLayout);
  const cancelScheduledLayout = useDb((s) => s.cancelScheduledLayout);

  const currentMk = monthKey(new Date());
  const nextMk = nextMonthKey();
  const nextLabel = monthLabel(parseMonthKey(nextMk));
  const currentLabel = monthLabel(parseMonthKey(currentMk));

  const current = scheduleFor(schedules, currentMk);
  const pending = scheduleFor(schedules, nextMk);
  const hasPending = !!pending && pending !== current;
  const history = sortSchedules(schedules).filter((s) => s.from < currentMk && s !== current);

  const [draft, setDraft] = useState<DraftRow[] | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const errors = draft?.map((r) => rowError(r, draft)) ?? [];
  const invalid = !draft || draft.length === 0 || errors.some(Boolean);
  const draftSlots = draft ? fromDraft(draft) : [];
  // Nothing to save from next month if it already gets exactly this layout.
  const unchangedNext =
    !!draft && sameLayout(draftSlots, (pending ?? current)?.slots ?? []);
  // Applying from this month is pointless if this month and next already match.
  const unchangedNow =
    !!draft && !hasPending && sameLayout(draftSlots, current?.slots ?? []);

  /** Assignments already made in month `mk` in slots the new layout drops. */
  function orphanedIn(mk: string): number {
    if (!draft) return 0;
    const keep = new Set(draftSlots.map((s) => s.id));
    let n = 0;
    for (const k in plan) {
      if (!k.startsWith(mk + "_") || !plan[k].length) continue;
      const slotId = k.slice(mk.length + 1, k.lastIndexOf("_"));
      if (!keep.has(slotId)) n++;
    }
    return n;
  }
  const orphanedNext = orphanedIn(nextMk);
  const orphanedNow = orphanedIn(currentMk);

  const turns = (n: number) => `${n} ${n === 1 ? "torn assignat" : "torns assignats"}`;

  function startEditing() {
    setDraft(toDraft((pending ?? current)?.slots ?? []));
  }

  function updateRow(key: string, patch: Partial<DraftRow>) {
    setDraft((rows) => rows?.map((r) => (r.key === key ? { ...r, ...patch } : r)) ?? rows);
  }

  function addRow() {
    setDraft((rows) => [
      ...(rows ?? []),
      { key: uid(), id: null, origDay: null, newId: newSlotId(), day: 1, start: "10:00", end: "12:00", locationId: "" },
    ]);
  }

  function save() {
    if (!draft || invalid) return;
    if (
      orphanedNext > 0 &&
      !window.confirm(
        `${nextLabel} ja té ${turns(orphanedNext)} que desapareixen amb la nova distribució i deixaran de mostrar-se. Vols continuar?`,
      )
    )
      return;
    scheduleWeeklyLayout(draftSlots);
    setDraft(null);
    toast.success(`Nova distribució a partir de ${nextLabel}`);
  }

  /** Apply the draft from the current month (which is already in progress). */
  function applyNow() {
    if (!draft || invalid) return;
    const lost = orphanedNow + orphanedNext;
    const warning = lost
      ? `\n\nHi ha ${turns(lost)} en franges que desapareixen; no s'esborren, però deixaran de mostrar-se.`
      : "";
    if (
      !window.confirm(
        `Aplicar la nova distribució ja a ${currentLabel} (mes en curs)? Els mesos anteriors no canvien.${warning}`,
      )
    )
      return;
    scheduleWeeklyLayout(draftSlots, currentMk);
    setDraft(null);
    toast.success(`Nova distribució a partir de ${currentLabel}`);
  }

  function cancelPending() {
    if (!window.confirm(`Cancel·lar el canvi programat per a ${nextLabel}?`)) return;
    cancelScheduledLayout();
    setDraft(null);
    toast.success("Canvi programat cancel·lat");
  }

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <CalendarClock className="size-4 text-primary" aria-hidden />
            Distribució setmanal
          </span>
        }
        description={`Torns fixos de cada setmana. Per defecte els canvis s'apliquen a partir del mes següent (${nextLabel}), però també es poden aplicar ja al mes en curs. Els mesos anteriors sempre conserven la seva distribució.`}
      />
      <CardBody className="space-y-5">
        {/* In effect now */}
        <section className="space-y-2">
          <div className="flex items-center gap-2">
            <h3 className="text-[13px] font-semibold">Vigent ara</h3>
            <Badge tone="neutral">
              {current?.from
                ? `des de ${monthLabel(parseMonthKey(current.from))}`
                : "des del principi"}
            </Badge>
          </div>
          <LayoutSummary names={names} slots={current?.slots ?? []} />
        </section>

        {/* Scheduled change */}
        {hasPending && !draft && (
          <section className="space-y-2 rounded-lg border border-[var(--primary)]/30 bg-primary-soft/40 p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[13px] font-semibold">Canvi programat</h3>
              <Badge tone="primary">a partir de {nextLabel}</Badge>
              <div className="ml-auto flex gap-1.5">
                <Button variant="ghost" size="sm" onClick={startEditing}>
                  <Pencil className="size-3.5" aria-hidden />
                  Editar
                </Button>
                <Button variant="danger" size="sm" onClick={cancelPending}>
                  <Undo2 className="size-3.5" aria-hidden />
                  Cancel·lar canvi
                </Button>
              </div>
            </div>
            <LayoutSummary names={names} slots={pending!.slots} />
          </section>
        )}

        {/* Editor */}
        {draft ? (
          <section className="space-y-3 rounded-lg border border-border-strong p-3.5">
            <div className="flex items-center gap-2">
              <h3 className="text-[13px] font-semibold">Nova distribució</h3>
              <Badge tone="primary">a partir de {nextLabel}</Badge>
            </div>

            <div className="space-y-2">
              {draft.map((r, i) => (
                <div key={r.key}>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="w-36">
                      <Select
                        aria-label="Dia de la setmana"
                        value={r.day}
                        onChange={(e) => updateRow(r.key, { day: Number(e.target.value) })}
                      >
                        {WEEKDAYS.map((d) => (
                          <option key={d} value={d}>
                            {DAYNAME_LONG[d]}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <input
                      type="time"
                      aria-label="Hora d'inici"
                      value={r.start}
                      onChange={(e) => updateRow(r.key, { start: e.target.value })}
                      className={TIME_INPUT}
                    />
                    <span className="text-text-subtle">–</span>
                    <input
                      type="time"
                      aria-label="Hora de fi"
                      value={r.end}
                      onChange={(e) => updateRow(r.key, { end: e.target.value })}
                      className={TIME_INPUT}
                    />
                    {(sortedLocations.length > 0 || r.locationId) && (
                      <div className="w-48">
                        <Select
                          aria-label="Lloc"
                          value={r.locationId}
                          onChange={(e) => updateRow(r.key, { locationId: e.target.value })}
                        >
                          <option value="">Sense lloc</option>
                          {sortedLocations.map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.name}
                            </option>
                          ))}
                          {r.locationId && !names[r.locationId] && (
                            <option value={r.locationId}>Lloc eliminat</option>
                          )}
                        </Select>
                      </div>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Treure torn"
                      onClick={() =>
                        setDraft((rows) => rows?.filter((x) => x.key !== r.key) ?? rows)
                      }
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </div>
                  {errors[i] && (
                    <p className="mt-1 text-[12px] text-danger">{errors[i]}</p>
                  )}
                </div>
              ))}
              {draft.length === 0 && (
                <p className="text-[12px] text-danger">Afegeix almenys un torn.</p>
              )}
            </div>

            <Button variant="outline" size="sm" onClick={addRow}>
              <Plus className="size-4" aria-hidden />
              Afegir torn
            </Button>

            {orphanedNext > 0 && (
              <div className="flex items-start gap-2 rounded-md bg-warning-soft px-3 py-2 text-[12px] text-warning">
                <AlertTriangle className="size-4 shrink-0 mt-px" aria-hidden />
                <span>
                  {nextLabel} ja té {turns(orphanedNext)} en franges que
                  desapareixen. Les assignacions no s'esborren, però deixaran de
                  mostrar-se.
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Button variant="ghost" onClick={() => setDraft(null)}>
                Descartar
              </Button>
              <Button
                variant="outline"
                disabled={invalid || unchangedNow}
                onClick={applyNow}
                title={`Aplica la distribució també al mes en curs (${currentLabel})`}
              >
                Aplicar ja des de {currentLabel}
              </Button>
              <Button variant="primary" disabled={invalid || unchangedNext} onClick={save}>
                Desar a partir de {nextLabel}
              </Button>
            </div>
          </section>
        ) : (
          !hasPending && (
            <Button variant="secondary" onClick={startEditing}>
              <Pencil className="size-4" aria-hidden />
              Canviar distribució a partir de {nextLabel}
            </Button>
          )
        )}

        {/* History */}
        {history.length > 0 && (
          <section className="border-t border-border pt-4">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-text-muted hover:text-text"
            >
              <History className="size-4" aria-hidden />
              {showHistory ? "Amagar historial" : `Veure historial (${history.length})`}
            </button>
            {showHistory && (
              <div className="mt-3 space-y-3">
                {[...history].reverse().map((h) => {
                  const next = sortSchedules(schedules).find((s) => s.from > h.from);
                  const until = next
                    ? monthLabel(shiftMonth(parseMonthKey(next.from), -1))
                    : null;
                  return (
                    <div key={h.from || "start"} className="space-y-1.5">
                      <div className="text-[12px] text-text-muted">
                        {h.from ? monthLabel(parseMonthKey(h.from)) : "Des del principi"}
                        {until && ` → ${until}`}
                      </div>
                      <LayoutSummary names={names} slots={h.slots} />
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </CardBody>
    </Card>
  );
}
