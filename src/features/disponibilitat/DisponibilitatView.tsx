import { useMemo, useState } from "react";
import { Info, Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { StatusPill } from "@/components/ui/StatusPill";
import { MonthBar } from "@/components/layout/MonthBar";
import { cn } from "@/lib/utils";
import { DAYNAME, monthKey, shiftMonth } from "@/lib/dates";
import { monthSlots } from "@/lib/schedule";
import { isAbsent } from "@/lib/planning";
import { useDb } from "@/store/db";
import { STATUS_RANK, type Occurrence } from "@/types";

/** A pending "mark unavailable" confirmation for an already-assigned day. */
interface Confirm {
  pid: string;
  occKey: string;
  nom: string;
  when: string;
}

function firstOfThisMonth() {
  const d = new Date();
  d.setDate(1);
  return d;
}

export function DisponibilitatView() {
  const people = useDb((s) => s.people);
  const monthAvail = useDb((s) => s.monthAvail);
  const plan = useDb((s) => s.plan);
  const toggleOffMonth = useDb((s) => s.toggleOffMonth);
  const unseatPerson = useDb((s) => s.unseatPerson);
  const settings = useDb((s) => s.settings);

  const [month, setMonth] = useState<Date>(firstOfThisMonth);
  const [query, setQuery] = useState("");
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const occs = useMemo(() => monthSlots({ settings }, month), [settings, month]);
  const mk = monthKey(month);

  const rows = useMemo(() => {
    const q = query.toLowerCase();
    return people
      .filter((p) => p.nom.toLowerCase().includes(q))
      .sort(
        (a, b) =>
          STATUS_RANK[b.status] - STATUS_RANK[a.status] ||
          a.nom.localeCompare(b.nom),
      );
  }, [people, query]);

  function dotLabel(o: Occurrence) {
    const loc = o.location ? ` ${o.location.slice(0, 3)}` : "";
    return `${DAYNAME[o.weekday]} ${o.dateNum}${o.tag === "matí" ? "m" : "t"}${loc}`;
  }

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div className="flex items-start gap-2.5 rounded-lg border border-[var(--info)]/30 bg-info-soft px-4 py-3 text-[13px] text-info">
        <Info className="size-4 mt-0.5 shrink-0" aria-hidden />
        <p>
          Marca qui <strong className="font-semibold">no pot</strong> en una data
          concreta del mes (surt en taronja). Les franges bloquejades de forma
          fixa surten en gris i els{" "}
          <strong className="font-semibold">períodes d'absència</strong> en
          vermell — totes dues s'editen al perfil del germà/ana. En{" "}
          <strong className="font-semibold">blau</strong>, els dies en què ja
          està assignat: si hi fas clic el podràs marcar com a no disponible i es
          traurà de l'assignació.
        </p>
      </div>

      <MonthBar
        month={month}
        onPrev={() => setMonth((m) => shiftMonth(m, -1))}
        onNext={() => setMonth((m) => shiftMonth(m, 1))}
        onPick={setMonth}
        right={
          <div className="w-60">
            <Input
              icon={Search}
              placeholder="Cercar germà…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        }
      />

      <Card className="overflow-hidden">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-border">
              <th className="text-left font-semibold text-[11px] uppercase tracking-wider text-text-muted px-4 py-2.5 w-56">
                Germà/ana
              </th>
              <th className="text-left font-semibold text-[11px] uppercase tracking-wider text-text-muted px-4 py-2.5">
                Dates del mes
              </th>
              <th className="text-center font-semibold text-[11px] uppercase tracking-wider text-text-muted px-4 py-2.5 w-28">
                Total dies
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr
                key={p.id}
                className="border-b border-border last:border-0 align-middle"
              >
                <td className="px-4 py-2.5">
                  <span className="inline-flex items-center gap-2">
                    <span className="font-medium">{p.nom}</span>
                    <StatusPill status={p.status} />
                  </span>
                </td>
                <td className="px-4 py-2.5">
                  <div className="flex flex-wrap gap-1.5">
                    {occs.map((o) => {
                      const fixed = p.fixedOff.includes(o.slotId);
                      const absent = isAbsent(p, o.dateObj);
                      const off = monthAvail[mk]?.[p.id]?.includes(o.key);
                      const locked = fixed || absent;
                      const assigned =
                        !locked && !off && (plan[o.key]?.includes(p.id) ?? false);
                      return (
                        <button
                          key={o.key}
                          type="button"
                          disabled={locked}
                          onClick={() => {
                            if (locked) return;
                            if (assigned) {
                              setConfirm({
                                pid: p.id,
                                occKey: o.key,
                                nom: p.nom,
                                when: `${o.label} ${o.dateNum} · ${o.time}${o.location ? ` · ${o.location}` : ""}`,
                              });
                            } else {
                              toggleOffMonth(mk, p.id, o.key);
                            }
                          }}
                          title={`${o.label} ${o.dateNum} · ${o.time}${o.location ? ` · ${o.location}` : ""}${
                            fixed
                              ? " (bloqueig fix)"
                              : absent
                                ? " (període d'absència)"
                                : assigned
                                  ? " (assignat · clic per marcar no disponible)"
                                  : off
                                    ? " (no disponible)"
                                    : ""
                          }`}
                          className={cn(
                            "text-[11px] leading-none px-1.5 py-1 rounded-md border transition-colors",
                            fixed &&
                              "bg-surface-2 border-border text-text-subtle line-through cursor-not-allowed",
                            absent &&
                              !fixed &&
                              "bg-danger-soft border-[var(--danger)]/30 text-danger line-through cursor-not-allowed",
                            !locked &&
                              off &&
                              "bg-warning-soft border-[var(--warning)]/40 text-warning line-through",
                            !locked &&
                              assigned &&
                              "bg-info-soft border-info text-info font-medium hover:bg-[var(--info)]/15",
                            !locked &&
                              !off &&
                              !assigned &&
                              "bg-surface border-border text-text-muted hover:border-warning hover:text-warning",
                          )}
                        >
                          {dotLabel(o)}
                        </button>
                      );
                    })}
                  </div>
                </td>
                <td className="px-4 py-2.5 text-center tabular-nums font-medium text-[13px]">
                  {Object.keys(plan).filter((k) => k.startsWith(mk) && plan[k].includes(p.id)).length}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={3} className="px-4 py-16 text-center text-text-muted">
                  Cap germà/ana coincideix amb la cerca.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      <Dialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Marcar com a no disponible?"
        description={confirm ? `${confirm.nom} · ${confirm.when}` : undefined}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Cancel·lar
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (!confirm) return;
                toggleOffMonth(mk, confirm.pid, confirm.occKey);
                unseatPerson(confirm.occKey, confirm.pid);
                setConfirm(null);
              }}
            >
              Marcar i treure del pla
            </Button>
          </>
        }
      >
        <p className="text-[13px] text-text-muted">
          Aquest germà/ana està{" "}
          <strong className="text-text font-medium">assignat</strong> aquest dia.
          Si el marques com a no disponible, es traurà de l'assignació d'aquell
          dia.
        </p>
      </Dialog>
    </div>
  );
}
