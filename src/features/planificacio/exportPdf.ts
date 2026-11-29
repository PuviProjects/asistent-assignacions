import { getSeated, personById } from "@/lib/planning";
import { DAYNAME_LONG, monthKey, monthLabel } from "@/lib/dates";
import { monthSlots } from "@/lib/schedule";
import type { Database, Occurrence } from "@/types";

/* =========================================================================
   MONTH GRID → PDF
   A shareable "quadrant" of the planned month: one row per week, one column
   per weekday that has turns. Each cell lists that day's turns (bold header
   with day and time, then location/note and the assigned people).
   jsPDF is loaded on demand so it doesn't weigh on the app's first load.
   ========================================================================= */

/** Kind of each text line inside a cell, used to style it when drawing. */
type LineKind = "head" | "muted" | "name" | "empty" | "gap";

interface CellLines {
  text: string[];
  kinds: LineKind[];
}

/** Lines of one cell: every turn of a weekday within a week. */
function cellLines(db: Database, occs: Occurrence[]): CellLines {
  const text: string[] = [];
  const kinds: LineKind[] = [];
  const push = (t: string, k: LineKind) => {
    text.push(t);
    kinds.push(k);
  };
  occs.forEach((o, i) => {
    if (i > 0) push("", "gap");
    push(`${o.label} ${o.dateNum} · ${o.time}`, "head");
    const extra = [o.location, o.special ? (o.note ? `Puntual: ${o.note}` : "Puntual") : o.note]
      .filter(Boolean)
      .join(" · ");
    if (extra) push(extra, "muted");
    const seated = getSeated(db, o.key);
    for (let s = 0; s < db.settings.seatsPerSlot; s++) {
      const p = seated[s] ? personById(db, seated[s]) : undefined;
      if (p) push(`• ${p.nom}`, "name");
      else push("• —", "empty");
    }
  });
  return { text, kinds };
}

const COLORS = {
  primary: [5, 150, 105] as [number, number, number], // emerald-600
  text: [24, 24, 27] as [number, number, number], // zinc-900
  muted: [113, 113, 122] as [number, number, number], // zinc-500
  faint: [161, 161, 170] as [number, number, number], // zinc-400
  border: [212, 212, 216] as [number, number, number], // zinc-300
  weekFill: [244, 244, 245] as [number, number, number], // zinc-100
};

/**
 * Build and download the PDF for the month of `month`. Returns false when the
 * month has no turns (nothing to export).
 */
export async function exportMonthPdf(db: Database, month: Date): Promise<boolean> {
  const doc = await buildMonthPdf(db, month);
  if (!doc) return false;
  doc.save(`planificacio-${monthKey(month)}.pdf`);
  return true;
}

/** Build the month grid PDF document (null when the month has no turns). */
export async function buildMonthPdf(db: Database, month: Date) {
  const occs = monthSlots(db, month);
  if (!occs.length) return null;

  const [{ jsPDF }, { autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);

  // Columns: weekdays with turns this month, Monday first.
  const weekdays = [...new Set(occs.map((o) => o.weekday))].sort(
    (a, b) => ((a + 6) % 7) - ((b + 6) % 7),
  );
  const weeks = [...new Set(occs.map((o) => o.week))].sort((a, b) => a - b);

  // Pre-compute each cell's lines and styles (row = week, col = weekday).
  const cells = new Map<string, CellLines>();
  const body = weeks.map((w, r) => [
    `Setmana ${w}`,
    ...weekdays.map((wd, c) => {
      const lines = cellLines(
        db,
        occs.filter((o) => o.week === w && o.weekday === wd),
      );
      cells.set(`${r}:${c + 1}`, lines);
      return lines.text.join("\n");
    }),
  ]);

  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12;
  const title = `Planificació de l'expositor · ${monthLabel(month)}`;
  const generated = new Date().toLocaleDateString("ca-ES");

  // Title block (first page).
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(...COLORS.text);
  doc.text(title, margin, margin + 4);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...COLORS.muted);
  const filled = occs.reduce((n, o) => n + getSeated(db, o.key).length, 0);
  doc.text(
    `${occs.length} torns · ${filled}/${occs.length * db.settings.seatsPerSlot} llocs coberts`,
    margin,
    margin + 10,
  );

  // Equal-width day columns after a narrow "Setmana" column.
  const weekColW = 18;
  const dayColW = (pageW - 2 * margin - weekColW) / weekdays.length;

  // Pick the largest font that fits the whole month on one page (estimated
  // from the tallest cell of each week); below the minimum, rows simply
  // continue on the next page.
  const tableTop = margin + 14;
  const available = pageH - tableTop - (margin + 4) - 9; // minus header row
  const lineHFor = (fs: number) => (fs * doc.getLineHeightFactor()) / doc.internal.scaleFactor;
  const maxLines = weeks.map((_, r) =>
    Math.max(
      1,
      ...weekdays.map((__, c) => cells.get(`${r}:${c + 1}`)?.text.length ?? 0),
    ),
  );
  const cellPadding = 1.8;
  const fontSize =
    [8.5, 8, 7.5, 7, 6.5, 6].find(
      (fs) =>
        maxLines.reduce((h, n) => h + n * lineHFor(fs) + 2 * cellPadding + 0.5, 0) <=
        available,
    ) ?? 6;
  const lineH = lineHFor(fontSize);

  autoTable(doc, {
    startY: tableTop,
    margin: { left: margin, right: margin, top: margin, bottom: margin + 4 },
    theme: "grid",
    head: [["", ...weekdays.map((d) => DAYNAME_LONG[d])]],
    body,
    styles: {
      font: "helvetica",
      fontSize,
      cellPadding,
      valign: "top",
      lineColor: COLORS.border,
      lineWidth: 0.2,
      textColor: COLORS.text,
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: COLORS.primary,
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 9,
      valign: "middle",
    },
    columnStyles: {
      0: {
        cellWidth: weekColW,
        fontStyle: "bold",
        fillColor: COLORS.weekFill,
        textColor: COLORS.muted,
      },
      ...Object.fromEntries(weekdays.map((_, i) => [i + 1, { cellWidth: dayColW }])),
    },
    rowPageBreak: "avoid",
    // Draw body cells ourselves so turn headers can be bold and the rest
    // muted, while autotable still measures heights from the plain text.
    willDrawCell: (data) => {
      if (data.section === "body" && data.column.index > 0) data.cell.text = [];
    },
    didDrawCell: (data) => {
      if (data.section !== "body" || data.column.index === 0) return;
      const lines = cells.get(`${data.row.index}:${data.column.index}`);
      if (!lines) return;
      const cell = data.cell;
      const x = cell.x + cell.padding("left");
      const maxW = cell.width - cell.padding("left") - cell.padding("right");
      let y = cell.y + cell.padding("top") + lineH * 0.8;
      lines.text.forEach((t, i) => {
        const kind = lines.kinds[i];
        doc.setFont("helvetica", kind === "head" ? "bold" : "normal");
        doc.setFontSize(fontSize);
        doc.setTextColor(
          ...(kind === "muted" ? COLORS.muted : kind === "empty" ? COLORS.faint : COLORS.text),
        );
        for (const part of doc.splitTextToSize(t, maxW) as string[]) {
          if (part) doc.text(part, x, y);
          y += lineH;
        }
      });
    },
    didDrawPage: () => {
      // Footer on every page.
      const page = doc.getCurrentPageInfo().pageNumber;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(...COLORS.faint);
      doc.text(`${title} · generat el ${generated}`, margin, pageH - 6);
      doc.text(`Pàgina ${page}`, pageW - margin, pageH - 6, { align: "right" });
    },
  });

  return doc;
}
