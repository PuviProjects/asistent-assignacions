import { useState } from "react";
import { CalendarPlus, RotateCcw, Trash2 } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import { DatePicker } from "@/components/ui/DatePicker";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/toast";
import { isoDate, monthLabel } from "@/lib/dates";
import { cancelledSlots, monthSlots, sortLocations } from "@/lib/schedule";
import { useDb } from "@/store/db";
import type { Occurrence } from "@/types";

const TIME_INPUT = cn(
  "h-9 w-[6.5rem] rounded-md bg-surface border border-border-strong px-2.5",
  "text-sm text-text tabular-nums outline-none transition-colors",
  "hover:border-text-subtle focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30",
);

/** "Dimecres 3 · 10:00–13:00 · Plaça Major · Fira" */
function describe(o: Occurrence): string {
  return [`${o.label} ${o.dateNum}`, o.time, o.location, o.note]
    .filter(Boolean)
    .join(" · ");
}

interface MonthSlotsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** First day of the month being planned. */
  month: Date;
}

/**
 * Month exceptions on top of the weekly layout: one-off turns on specific
 * dates, and weekly turns cancelled on a given date.
 */
export function MonthSlotsDialog({ open, onOpenChange, month }: MonthSlotsDialogProps) {
  const settings = useDb((s) => s.settings);
  const plan = useDb((s) => s.plan);
  const addDateSlot = useDb((s) => s.addDateSlot);
  const removeDateSlot = useDb((s) => s.removeDateSlot);
  const restoreOccurrence = useDb((s) => s.restoreOccurrence);

  const [date, setDate] = useState("");
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("13:00");
  const [locationId, setLocationId] = useState("");
  const [note, setNote] = useState("");

  const label = monthLabel(month);
  const first = isoDate(new Date(month.getFullYear(), month.getMonth(), 1));
  const last = isoDate(new Date(month.getFullYear(), month.getMonth() + 1, 0));
  const locations = sortLocations(settings.locations);

  const occs = monthSlots({ settings }, month);
  const oneOffs = occs.filter((o) => o.special);
  const cancelled = cancelledSlots({ settings }, month);

  const error = (() => {
    if (!date) return null;
    if (!start || !end) return "Indica l'hora d'inici i de fi";
    if (start >= end) return "L'hora de fi ha de ser posterior a la d'inici";
    const day = Number(date.slice(8, 10));
    const clash = occs.find(
      (o) =>
        o.dateNum === day &&
        o.time.startsWith(start) &&
        (o.locationId ?? "") === locationId,
    );
    if (clash) return `Ja hi ha un torn a aquesta hora i lloc: ${describe(clash)}`;
    return null;
  })();

  function add() {
    if (!date || error) return;
    const n = note.trim();
    addDateSlot({
      date,
      time: `${start}–${end}`,
      ...(locationId ? { locationId } : {}),
      ...(n ? { note: n } : {}),
    });
    toast.success("Torn puntual afegit");
    setDate("");
    setNote("");
  }

  function remove(o: Occurrence) {
    const seated = plan[o.key]?.length ?? 0;
    const msg = seated
      ? `Eliminar el torn puntual «${describe(o)}»? Es trauran les ${seated} persones assignades.`
      : `Eliminar el torn puntual «${describe(o)}»?`;
    if (!window.confirm(msg)) return;
    removeDateSlot(o.slotId);
    toast.success("Torn puntual eliminat");
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Torns de ${label}`}
      description="Afegeix torns puntuals en dates concretes o recupera torns habituals anul·lats. La distribució setmanal no canvia."
      className="w-[min(640px,calc(100vw-32px))]"
      footer={
        <Button variant="ghost" onClick={() => onOpenChange(false)}>
          Tancar
        </Button>
      }
    >
      <div className="space-y-6">
        {/* Add a one-off turn */}
        <section className="space-y-2.5">
          <h3 className="text-[13px] font-semibold">Afegir torn puntual</h3>
          <div className="flex flex-wrap items-center gap-2">
            <DatePicker
              value={date}
              onChange={setDate}
              minISO={first}
              maxISO={last}
              placeholder="Tria el dia"
              className="w-44"
            />
            <input
              type="time"
              aria-label="Hora d'inici"
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className={TIME_INPUT}
            />
            <span className="text-text-subtle">–</span>
            <input
              type="time"
              aria-label="Hora de fi"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              className={TIME_INPUT}
            />
            {locations.length > 0 && (
              <div className="w-44">
                <Select
                  aria-label="Lloc"
                  value={locationId}
                  onChange={(e) => setLocationId(e.target.value)}
                >
                  <option value="">Sense lloc</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <div className="flex-1 min-w-48">
              <Input
                aria-label="Nota"
                placeholder="Nota (opcional), ex.: Fira de Sant Jordi"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
            <Button variant="primary" disabled={!date || !!error} onClick={add}>
              <CalendarPlus className="size-4" aria-hidden />
              Afegir torn
            </Button>
          </div>
          {error && <p className="text-[12px] text-danger">{error}</p>}
        </section>

        {/* Existing one-off turns */}
        <section className="space-y-2">
          <h3 className="text-[13px] font-semibold">Torns puntuals ({oneOffs.length})</h3>
          {oneOffs.length === 0 ? (
            <p className="text-[13px] text-text-subtle">Cap torn puntual aquest mes.</p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {oneOffs.map((o) => (
                <li key={o.key} className="flex items-center gap-2 px-3 py-2">
                  <span className="flex-1 min-w-0 text-[13px]">{describe(o)}</span>
                  {(plan[o.key]?.length ?? 0) > 0 && (
                    <span className="text-[11px] text-text-muted shrink-0">
                      {plan[o.key].length} assignats
                    </span>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Eliminar ${describe(o)}`}
                    onClick={() => remove(o)}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Cancelled weekly turns */}
        <section className="space-y-2">
          <h3 className="text-[13px] font-semibold">Torns habituals anul·lats ({cancelled.length})</h3>
          {cancelled.length === 0 ? (
            <p className="text-[13px] text-text-subtle">
              Cap. Per anul·lar un torn habitual un dia concret (p. ex. un festiu),
              fes servir el botó d'anul·lar a la targeta del torn.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {cancelled.map((o) => (
                <li key={o.key} className="flex items-center gap-2 px-3 py-2">
                  <span className="flex-1 min-w-0 text-[13px] text-text-muted line-through">
                    {describe(o)}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      restoreOccurrence(o.key);
                      toast.success("Torn recuperat");
                    }}
                  >
                    <RotateCcw className="size-3.5" aria-hidden />
                    Recuperar
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Dialog>
  );
}
