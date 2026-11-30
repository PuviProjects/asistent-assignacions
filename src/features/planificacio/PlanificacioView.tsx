import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronDown, Eraser, FileDown, RefreshCw, Zap } from "lucide-react";
import { SlotText } from "slot-text/react";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import {
  Dropdown,
  DropdownContent,
  DropdownItem,
  DropdownTrigger,
} from "@/components/ui/DropdownMenu";
import { MonthBar } from "@/components/layout/MonthBar";
import {
  getSeated,
  occMonthKey,
  personById,
  slotWarnings,
  countThisMonth,
  strictCapReached,
} from "@/lib/planning";
import { shiftMonth, monthKey } from "@/lib/dates";
import { monthSlots } from "@/lib/schedule";
import { useDb } from "@/store/db";
import type { Database } from "@/types";
import { SlotCard } from "./SlotCard";
import { SuggestionsPanel } from "./SuggestionsPanel";
import { MonthSlotsDialog } from "./MonthSlotsDialog";
import { exportMonthPdf } from "./exportPdf";
import type { Occurrence } from "@/types";
import { PersonInfoPanel } from "./PersonInfoPanel";

type Selection =
  | { type: "seat"; occKey: string }
  | { type: "person"; pid: string }
  | null;

function nextMonth() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + 1);
  return d;
}

function Kpi({
  value,
  label,
  tone,
}: {
  value: string | number;
  label: string;
  tone?: "warn" | "ok";
}) {
  return (
    <div className="bg-surface-2 rounded-lg px-4 py-3">
      <SlotText
        text={String(value)}
        className="block text-2xl font-semibold tabular-nums"
        style={
          tone
            ? { color: tone === "warn" ? "var(--warning)" : "var(--success)" }
            : undefined
        }
      />
      <div className="text-[11px] uppercase tracking-wider text-text-muted mt-0.5">
        {label}
      </div>
    </div>
  );
}

export function PlanificacioView() {
  const people = useDb((s) => s.people);
  const monthAvail = useDb((s) => s.monthAvail);
  const plan = useDb((s) => s.plan);
  const seatPerson = useDb((s) => s.seatPerson);
  const unseatPerson = useDb((s) => s.unseatPerson);
  const moveSeat = useDb((s) => s.moveSeat);
  const clearMonth = useDb((s) => s.clearMonth);
  const runAutoAssign = useDb((s) => s.runAutoAssign);
  const settings = useDb((s) => s.settings);
  const cancelOccurrence = useDb((s) => s.cancelOccurrence);
  const removeDateSlot = useDb((s) => s.removeDateSlot);
  const [monthSlotsOpen, setMonthSlotsOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const db: Database = useMemo(
    () => ({ people, monthAvail, plan, settings }),
    [people, monthAvail, plan, settings],
  );

  /**
   * People who would go over their strict monthly maximum by joining month
   * `mk`. Each entry is a ready-to-read line for the confirmation.
   */
  function capOverrides(pids: { pid: string; mk: string }[]): string[] {
    const lines: string[] = [];
    for (const { pid, mk } of pids) {
      const p = personById(db, pid);
      if (p && strictCapReached(db, p, mk)) {
        const max = db.settings.statusTarget[p.status];
        lines.push(`${p.nom}: ja va ${countThisMonth(db, mk, pid)}× (màxim estricte ${max})`);
      }
    }
    return lines;
  }

  /** Ask before overriding a strict maximum. True to go ahead. */
  function confirmOverride(lines: string[]): boolean {
    if (!lines.length) return true;
    return window.confirm(
      `Superaria el màxim mensual estricte:\n\n${lines.join("\n")}\n\nVols assignar igualment?`,
    );
  }

  /** Download the planned month as a PDF grid to share. */
  async function handleExportPdf() {
    setExporting(true);
    try {
      const ok = await exportMonthPdf(db, month);
      if (ok) toast.success("PDF descarregat");
      else toast.error("Aquest mes no té torns per exportar");
    } catch {
      toast.error("No s'ha pogut generar el PDF");
    } finally {
      setExporting(false);
    }
  }

  /** Cancel a weekly turn on its date, or remove a one-off turn. */
  function handleCancel(occ: Occurrence) {
    const seated = plan[occ.key]?.length ?? 0;
    const when = `${occ.label} ${occ.dateNum} · ${occ.time}${occ.location ? ` · ${occ.location}` : ""}`;
    const extra = seated ? ` Es trauran les ${seated} persones assignades.` : "";
    const msg = occ.special
      ? `Eliminar el torn puntual ${when}?${extra}`
      : `Anul·lar el torn ${when} només aquest dia?${extra} El podràs recuperar des de «Torns del mes».`;
    if (!window.confirm(msg)) return;
    if (occ.special) removeDateSlot(occ.slotId);
    else cancelOccurrence(occ.key);
    setSelection(null);
    toast.success(occ.special ? "Torn puntual eliminat" : "Torn anul·lat aquest dia");
  }

  function handleSeat(occKey: string, pid: string) {
    const over = capOverrides([{ pid, mk: occMonthKey(occKey) }]);
    if (!confirmOverride(over)) return;
    if (!seatPerson(occKey, pid)) {
      toast.error("No s'ha pogut assignar");
      return;
    }
    if (over.length) toast.warning("Assignat per sobre del màxim estricte", over.join(" · "));
  }

  function handleMove(
    from: { occKey: string; pid: string },
    to: { occKey: string; pid?: string },
  ) {
    // Within a month nobody's count changes; across months whoever arrives
    // may go over a strict maximum, so confirm first.
    const fromMk = occMonthKey(from.occKey);
    const toMk = occMonthKey(to.occKey);
    const over =
      fromMk === toMk
        ? []
        : capOverrides([
            { pid: from.pid, mk: toMk },
            ...(to.pid ? [{ pid: to.pid, mk: fromMk }] : []),
          ]);
    if (!confirmOverride(over)) return;
    if (moveSeat(from, to) && over.length)
      toast.warning("Mogut per sobre del màxim estricte", over.join(" · "));
  }

  const [month, setMonth] = useState<Date>(nextMonth);
  const [selection, setSelection] = useState<Selection>(null);

  // Detect when the sticky month bar is pinned under the navbar (top-14 = 56px)
  // so it can compact horizontally once it sticks.
  const barRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const onScroll = () => {
      const el = barRef.current;
      if (el) setStuck(el.getBoundingClientRect().top <= 56);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const selectedSeatKey = selection?.type === "seat" ? selection.occKey : null;
  const selectedPid = selection?.type === "person" ? selection.pid : null;

  const occs = useMemo(() => monthSlots({ settings }, month), [settings, month]);
  const mk = monthKey(month);

  const kpis = useMemo(() => {
    let filled = 0;
    let warn = 0;
    const distinct = new Set<string>();
    for (const o of occs) {
      const seated = getSeated(db, o.key);
      filled += seated.length;
      seated.forEach((id) => distinct.add(id));
      if (slotWarnings(db, o).length) warn++;
    }
    return {
      count: occs.length,
      filled,
      total: occs.length * db.settings.seatsPerSlot,
      distinct: distinct.size,
      warn,
    };
  }, [db, occs]);

  const byWeek = useMemo(() => {
    const map = new Map<number, typeof occs>();
    for (const o of occs) {
      const arr = map.get(o.week) ?? [];
      arr.push(o);
      map.set(o.week, arr);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [occs]);

  // One column per weekday present in this month's layout (Monday first).
  const weekdays = useMemo(
    () =>
      [...new Set(occs.map((o) => o.weekday))].sort(
        (a, b) => ((a + 6) % 7) - ((b + 6) % 7),
      ),
    [occs],
  );

  const selectedOcc = occs.find((o) => o.key === selectedSeatKey) ?? null;

  function changeMonth(delta: number) {
    setMonth((m) => shiftMonth(m, delta));
    setSelection(null);
  }

  function pickMonth(d: Date) {
    setMonth(d);
    setSelection(null);
  }

  function handleClear() {
    if (!window.confirm("Buidar totes les assignacions d'aquest mes?")) return;
    clearMonth(mk);
    setSelection(null);
    toast.success("Mes buidat");
  }

  function handleAuto() {
    runAutoAssign(month);
    toast.success("Assignació automàtica completada");
  }

  function handleRedoAll() {
    if (
      !window.confirm(
        "Refer tot el mes? Es perdran totes les assignacions actuals i es tornaran a generar des de zero.",
      )
    )
      return;
    clearMonth(mk);
    runAutoAssign(month);
    setSelection(null);
    toast.success("Mes refet de nou");
  }

  return (
    <div className="max-w-[1700px] mx-auto">
      <MonthSlotsDialog
        open={monthSlotsOpen}
        onOpenChange={setMonthSlotsOpen}
        month={month}
      />
      {/* Sticky month bar — a frosted header whose blur and background tint
          dissolve progressively into the content scrolling beneath it (via a
          gradient mask), so there's no hard cut line. The backdrop layer is
          absolute, so its fade overhang doesn't reserve layout space. Once it
          pins under the navbar it compacts horizontally for a condensed feel. */}
      <div ref={barRef} className="sticky top-14 z-30 -mt-4 pointer-events-none">
        <div
          aria-hidden
          className="absolute inset-x-0 top-0 bottom-[-2.25rem] backdrop-blur-md bg-gradient-to-b from-bg from-45% to-transparent [mask-image:linear-gradient(to_bottom,#000_0%,#000_52%,transparent_100%)] [-webkit-mask-image:linear-gradient(to_bottom,#000_0%,#000_52%,transparent_100%)]"
        />
        <div
          className={cn(
            "relative pointer-events-auto pt-3 pb-4 transition-[padding] duration-300 ease-out",
            stuck ? "px-5" : "px-0",
          )}
        >
        <MonthBar
          month={month}
          onPrev={() => changeMonth(-1)}
          onNext={() => changeMonth(1)}
          onPick={pickMonth}
          right={
            <div className="flex items-center gap-2.5">
              <Button
                variant="secondary"
                onClick={handleExportPdf}
                loading={exporting}
                title="Descarrega el quadrant d'aquest mes en PDF per compartir-lo"
              >
                {!exporting && <FileDown className="size-4" aria-hidden />}
                Exportar PDF
              </Button>
              <Button variant="secondary" onClick={() => setMonthSlotsOpen(true)}>
                <CalendarDays className="size-4" aria-hidden />
                Torns del mes
              </Button>
              <Button variant="secondary" onClick={handleClear}>
                <Eraser className="size-4" aria-hidden />
                Buidar mes
              </Button>
              <div className="flex items-center">
                <Button
                  variant="primary"
                  onClick={handleAuto}
                  className="rounded-r-none"
                >
                  <Zap className="size-4" aria-hidden />
                  Assignació automàtica
                </Button>
                <Dropdown>
                  <DropdownTrigger asChild>
                    <Button
                      variant="primary"
                      size="icon"
                      aria-label="Més opcions d'assignació"
                      className="w-8 rounded-l-none border-l border-[var(--primary-fg)]/20"
                    >
                      <ChevronDown className="size-4" aria-hidden />
                    </Button>
                  </DropdownTrigger>
                  <DropdownContent>
                    <DropdownItem
                      onSelect={handleRedoAll}
                      danger
                      icon={<RefreshCw className="size-4" aria-hidden />}
                    >
                      Refer tot el mes
                    </DropdownItem>
                  </DropdownContent>
                </Dropdown>
              </div>
            </div>
          }
        />
        </div>
      </div>

      {occs.length === 0 ? (
        <div className="text-center py-20 text-text-muted">
          <h3 className="text-lg font-semibold text-text">Cap data aquest mes</h3>
          <p className="mt-1 text-sm">
            La distribució setmanal d'aquest mes no té cap torn configurat. Pots afegir torns puntuals des de «Torns del mes».
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[11rem_minmax(0,1fr)_340px] gap-5 items-start">
          {/* KPIs — vertical column, sticky on the left. */}
          <div className="grid grid-cols-2 gap-3 lg:flex lg:flex-col lg:sticky lg:top-40">
            <Kpi value={kpis.count} label="Assignacions" />
            <Kpi value={`${kpis.filled}/${kpis.total}`} label="Llocs coberts" />
            <Kpi value={kpis.distinct} label="Germans implicats" />
            <Kpi
              value={kpis.warn}
              label="Avisos"
              tone={kpis.warn ? "warn" : "ok"}
            />
          </div>

          <div className="space-y-6">
            {byWeek.map(([week, weekOccs]) => (
              <div key={week}>
                <div className="text-[11px] uppercase tracking-wider text-text-muted font-semibold mb-2.5 ml-0.5">
                  Setmana {week}
                </div>
                <div
                  className="grid gap-3"
                  style={{
                    gridTemplateColumns: `repeat(${weekdays.length}, minmax(0, 1fr))`,
                  }}
                >
                  {weekdays.map((wd) => (
                    <div key={wd} className="flex flex-col gap-3">
                      {weekOccs.filter((o) => o.weekday === wd).map((occ) => (
                        <SlotCard
                          key={occ.key}
                          occ={occ}
                          db={db}
                          selected={selectedSeatKey === occ.key}
                          selectedPid={selectedPid}
                          onSelect={(k) => setSelection({ type: "seat", occKey: k })}
                          onSelectPerson={(pid) =>
                            setSelection({ type: "person", pid })
                          }
                          onRemove={unseatPerson}
                          onMove={handleMove}
                          onCancel={handleCancel}
                        />
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="lg:sticky lg:top-40">
            {selectedPid ? (
              <PersonInfoPanel
                pid={selectedPid}
                db={db}
                month={month}
                onClose={() => setSelection(null)}
              />
            ) : (
              <SuggestionsPanel occ={selectedOcc} db={db} onAssign={handleSeat} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
