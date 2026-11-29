import { useState } from "react";
import { MapPin, Plus, Trash2 } from "lucide-react";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { toast } from "@/lib/toast";
import { locationInUse, sortLocations } from "@/lib/schedule";
import { useDb } from "@/store/db";
import type { Location } from "@/types";

/** One editable location row; changes are saved when the field loses focus. */
function LocationRow({ loc, inUse }: { loc: Location; inUse: boolean }) {
  const updateLocation = useDb((s) => s.updateLocation);
  const removeLocation = useDb((s) => s.removeLocation);
  const [name, setName] = useState(loc.name);
  const [address, setAddress] = useState(loc.address ?? "");

  function commit() {
    const n = name.trim();
    if (!n) {
      setName(loc.name); // a location always needs a name
      return;
    }
    const a = address.trim();
    if (n !== loc.name || a !== (loc.address ?? "")) {
      updateLocation(loc.id, { name: n, ...(a ? { address: a } : {}) });
    }
  }

  function remove() {
    if (!window.confirm(`Eliminar el lloc «${loc.name}»?`)) return;
    if (removeLocation(loc.id)) toast.success("Lloc eliminat");
  }

  return (
    <div className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0">
      <div className="flex-1 min-w-40">
        <Input
          aria-label="Nom del lloc"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      </div>
      <div className="flex-1 min-w-40">
        <Input
          aria-label="Adreça o notes"
          placeholder="Adreça o notes (opcional)"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
      </div>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Eliminar ${loc.name}`}
        title={
          inUse
            ? "No es pot eliminar: la distribució setmanal (o el seu historial) l'utilitza"
            : "Eliminar lloc"
        }
        disabled={inUse}
        onClick={remove}
      >
        <Trash2 className="size-4" aria-hidden />
      </Button>
    </div>
  );
}

export function LocationsCard() {
  const locations = useDb((s) => s.settings.locations);
  const schedules = useDb((s) => s.settings.weeklySchedules);
  const addLocation = useDb((s) => s.addLocation);
  const [newName, setNewName] = useState("");

  const duplicate = locations.some(
    (l) => l.name.trim().toLowerCase() === newName.trim().toLowerCase(),
  );

  function add() {
    const n = newName.trim();
    if (!n || duplicate) return;
    addLocation({ name: n });
    setNewName("");
    toast.success(`Lloc «${n}» afegit`);
  }

  return (
    <Card>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <MapPin className="size-4 text-primary" aria-hidden />
            Llocs
          </span>
        }
        description="On es munta l'expositor. Cada torn de la distribució setmanal es pot assignar a un lloc, i el mateix horari pot tenir torns a llocs diferents."
      />
      <CardBody className="space-y-4">
        {locations.length === 0 ? (
          <p className="text-[13px] text-text-subtle">
            Encara no hi ha cap lloc. Els torns sense lloc continuen funcionant
            com fins ara.
          </p>
        ) : (
          <div className="divide-y divide-border">
            {sortLocations(locations).map((l) => (
              <LocationRow
                key={`${l.id}|${l.name}|${l.address ?? ""}`}
                loc={l}
                inUse={locationInUse(schedules, l.id)}
              />
            ))}
          </div>
        )}

        <form
          className="flex flex-wrap items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <div className="flex-1 min-w-48">
            <Input
              aria-label="Nom del nou lloc"
              placeholder="Nom del nou lloc (ex.: Plaça Major)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            {duplicate && newName.trim() && (
              <p className="mt-1 text-[12px] text-danger">Ja hi ha un lloc amb aquest nom.</p>
            )}
          </div>
          <Button type="submit" variant="secondary" disabled={!newName.trim() || duplicate}>
            <Plus className="size-4" aria-hidden />
            Afegir lloc
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}
