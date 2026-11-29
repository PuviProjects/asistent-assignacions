import { useMemo, useState } from "react";
import { Info, Search, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { StatusPill } from "@/components/ui/StatusPill";
import { MonthBar } from "@/components/layout/MonthBar";
import { cn } from "@/lib/utils";
import { DAYNAME, monthKey, shiftMonth } from "@/lib/dates";
import { monthSlots, timeBlocks } from "@/lib/schedule";
import { countThisMonth, hasStrictCap, isAbsent } from "@/lib/planning";
import { useDb } from "@/store/db";
import { STATUS_RANK, type Database, type Occurrence } from "@/types";

/** A pending "mark unavailable" confirmation for an already-assigned block. */
interface Confirm {
  pid: string;
  /** All turns of the time block (marked off together). */
  keys: string[];
  /** Turns of the block the person is seated in (they're removed). */
  seatedKeys: string[];
  nom: string;
  when: string;
}

/** "Dt 1m" — weekday, day and period of a time block. */
function blockLabel(o: Occurrence) {
  return `${DAYNAME[o.weekday]} ${o.dateNum}${o.tag === "matí" ? "m" : "t"}`;
}

/** "Dimarts 1 · 09:00–14:00 · Plaça Major · Fira" */
function describeOcc(o: Occurrence) {
  return [`${o.label} ${o.dateNum}`, o.time, o.location, o.note]
    .filter(Boolean)
    .join(" · ");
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
  const unseatPerson = useDb((s) => s.unseatPerson);
  const setOffMonth = useDb((s) => s.setOffMonth);
  const settings = useDb((s) => s.settings);

  const db: Database = useMemo(
    () => ({ people, monthAvail, plan, settings }),
    [people, monthAvail, plan, settings],
  );

  const [month, setMonth] = useState<Date>(firstOfThisMonth);
  const [query, setQuery] = useState("");
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const occs = useMemo(() => monthSlots({ settings }, month), [settings, month]);
  // Turns at the same time (e.g. at different locations) form one block:
  // availability is about the person's time, not the place.
  const blocks = useMemo(() => timeBlocks(occs), [occs]);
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


  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div className="flex items-start gap-2.5 rounded-lg border border-[var(--info)]/30 bg-info-soft px-4 py-3 text-[13px] text-info">
        <Info className="size-4 mt-0.5 shrink-0" aria-hidden />
        <p>
          Marca qui <strong className="font-semibold">no pot</strong> en una data
          concreta del mes (surt en taronja). Els torns a la mateixa hora en llocs
          diferents surten junts: si no pot, no pot a cap lloc. Les franges
          bloquejades de forma fixa surten en gris i els{" "}
          <strong className="font-semibold">períodes d'absència</strong> en
          vermell — totes dues s'editen al perfil del germà/ana. En{" "}
          <strong className="font-semibold">blau</strong>, els dies en què ja
          està assignat: si hi fas clic el podràs marcar com a no disponible i es
          traurà de l'assignació. Els{" "}
          <strong className="font-semibold">torns puntuals</strong> del mes porten
          una <Sparkles className="inline size-3 -mt-0.5" aria-label="estrella" />;
          els torns anul·lats no hi surten.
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
              <th
                className="text-center font-semibold text-[11px] uppercase tracking-wider text-text-muted px-4 py-2.5 w-32"
                title="Torns assignats aquest mes / objectiu mensual del seu status"
              >
                Assignats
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
                    {blocks.map((block) => {
                      const first = block[0];
                      const keys = block.map((o) => o.key);
                      const absent = isAbsent(p, first.dateObj);
                      // Fixed only if every turn of the block is blocked.
                      const fixedOccs = block.filter((o) => p.fixedOff.includes(o.slotId));
                      const fixed = fixedOccs.length === block.length;
                      const offKeys = monthAvail[mk]?.[p.id] ?? [];
                      const off = keys.some((k) => offKeys.includes(k));
                      const locked = fixed || absent;
                      const seatedOccs = block.filter((o) => plan[o.key]?.includes(p.id));
                      const assigned = !locked && !off && seatedOccs.length > 0;
                      const special = block.some((o) => o.special);
                      const lines = block.map((o) => {
                        const notes = [
                          p.fixedOff.includes(o.slotId) && "bloqueig fix",
                          plan[o.key]?.includes(p.id) && "assignat",
                        ].filter(Boolean);
                        return describeOcc(o) + (notes.length ? ` (${notes.join(", ")})` : "");
                      });
                      const state = fixed
                        ? "bloqueig fix"
                        : absent
                          ? "període d'absència"
                          : assigned
                            ? "assignat · clic per marcar no disponible"
                            : off
                              ? "no disponible · clic per tornar-lo a posar disponible"
                              : "clic per marcar no disponible";
                      return (
                        <button
                          key={first.key}
                          type="button"
                          disabled={locked}
                          onClick={() => {
                            if (locked) return;
                            if (assigned) {
                              setConfirm({
                                pid: p.id,
                                keys,
                                seatedKeys: seatedOccs.map((o) => o.key),
                                nom: p.nom,
                                when: seatedOccs.map(describeOcc).join(" / "),
                              });
                            } else {
                              setOffMonth(mk, p.id, keys, !off);
                            }
                          }}
                          title={`${lines.join("\n")}\n— ${state}`}
                          className={cn(
                            "inline-flex items-center gap-0.5 text-[11px] leading-none px-1.5 py-1 rounded-md border transition-colors",
                            special && "border-dashed",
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
                          {special && <Sparkles className="size-2.5 shrink-0" aria-hidden />}
                          {blockLabel(first)}
                          {block.length > 1 && (
                            <span className="text-[10px] opacity-70">×{block.length}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </td>
                <td className="px-4 py-2.5 text-center tabular-nums font-medium text-[13px]">
                  {(() => {
                    const n = countThisMonth(db, mk, p.id);
                    const target = settings.statusTarget[p.status];
                    const strict = hasStrictCap(db, p);
                    const over = n > target;
                    return (
                      <span
                        title={
                          strict
                            ? `Màxim estricte: ${target} al mes`
                            : `Objectiu orientatiu: ${target} al mes`
                        }
                        className={cn(
                          over && strict && "text-danger",
                          over && !strict && "text-warning",
                        )}
                      >
                        {n}
                        <span className="text-text-subtle font-normal"> / {target}</span>
                        {strict && <span className="text-[10px] text-text-subtle"> màx</span>}
                      </span>
                    );
                  })()}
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
                setOffMonth(mk, confirm.pid, confirm.keys, true);
                for (const k of confirm.seatedKeys) unseatPerson(k, confirm.pid);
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
