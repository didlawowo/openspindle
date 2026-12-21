import "../../src/styles.css"
import { useCallback, useState } from "react"
import { createRoot } from "react-dom/client"
import { Button } from "../../src/components/ui/button"
import { Slider } from "../../src/components/ui/slider"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../src/components/ui/select"
import { Stage } from "./stage"
import type { Recording } from "../z1-simulator/scan/report.ts"
import type { Pose } from "../../src/domain/probing/tasks/scan/geometry.ts"

const recordings: Recording[] = JSON.parse(
  document.getElementById("data")!.textContent
)
const kinds = {
  transfer: "Transfert",
  lower: "Descente",
  search: "Recherche",
  withdraw: "Retrait",
  lift: "Remontée",
}
const mm = (v: number) =>
  v.toLocaleString("fr-FR", { maximumFractionDigits: 3 })
const xyz = (p: Pose) => p.map(mm).join("  /  ")

function eventLabel(event: Recording["events"][number]) {
  if (event.fault) return "Arrêt"
  if (event.refusal) return "Refus"
  return event.refinement ? "Affinage" : "Contact"
}

function Replay({ record }: { record: Recording }) {
  const { events, stopped, profile, references, errors } = record
  const last = events.length - 1
  const [index, setIndex] = useState(last)
  const [playing, setPlaying] = useState(false)
  const [paths, setPaths] = useState(true)
  const advance = useCallback(() => {
    if (index === last) setPlaying(false)
    else setIndex(index + 1)
  }, [index, last])
  function seek(i: number) {
    setPlaying(false)
    setIndex(i)
  }
  const e = events[index]
  const contacts = events.filter((v) => v.contact)
  const refusals = events.filter((v) => v.refusal)
  const noteworthy = events.flatMap((v, i) =>
    v.refusal || v.fault || v.contact ? [i] : []
  )
  const error = errors[index]
  const top = events.find((v) => v.plane)?.plane
  const gap = Math.max(...contacts.map((v) => v.residual ?? 0))
  const peak = events.findIndex(
    (v) =>
      v.refinement &&
      v.contact &&
      Math.hypot(...v.contact.map((n, i) => n - v.expected[i])) >= gap - 1e-6
  )
  return (
    <>
      <p className="mb-4 text-sm text-muted-foreground">{record.description}</p>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_330px]">
        <section className="min-w-0">
          <Stage {...{ record, index, paths, playing, advance }} />
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 py-3 text-xs">
            <span className="text-amber-200">Cible prévue</span>
            {profile && (
              <span className="text-emerald-300">Contact simulé</span>
            )}
            <span className="text-orange-400">Zone refusée</span>
            {profile && <span className="text-sky-300">Trajet</span>}
            <span className="ml-auto text-muted-foreground">
              Glisser pour tourner · Molette pour zoomer
            </span>
          </div>
          <div className="my-3 flex items-center gap-4">
            <Slider
              min={0}
              max={last}
              value={[index]}
              onValueChange={(v) => seek(typeof v === "number" ? v : v[0])}
              thumbProps={{ "aria-label": "Étape du rejeu" }}
            />
            <span className="font-numeric text-sm whitespace-nowrap">
              {index + 1} / {events.length}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="lg"
              onClick={() => {
                if (index === last && !playing) setIndex(0)
                setPlaying(!playing)
              }}
            >
              {playing ? "Pause" : "Lecture"}
            </Button>
            <Button
              size="lg"
              variant="outline"
              disabled={!index}
              onClick={() => seek(index - 1)}
            >
              Précédent
            </Button>
            <Button
              size="lg"
              variant="outline"
              disabled={index === last}
              onClick={() => seek(index + 1)}
            >
              Suivant
            </Button>
            <Button
              size="lg"
              variant="secondary"
              onClick={() =>
                seek(noteworthy.find((i) => i > index) ?? noteworthy.at(0) ?? 0)
              }
            >
              Prochain relevé
            </Button>
            {profile && (
              <Button
                size="lg"
                variant="ghost"
                onClick={() => setPaths(!paths)}
              >
                {paths ? "Masquer le trajet" : "Afficher le trajet"}
              </Button>
            )}
          </div>
        </section>
        <aside className="flex flex-col gap-3 text-sm">
          <div className="rounded-xl border bg-card p-4">
            <p className="text-xs tracking-widest text-muted-foreground">
              BILAN DU REJEU
            </p>
            <p className="mt-1 font-numeric text-lg">
              {contacts.length} {contacts.length > 1 ? "contacts" : "contact"} ·{" "}
              {refusals.length} refus
            </p>
            {stopped && <p className="text-destructive">Arrêt · {stopped}</p>}
            {record.remaining > 0 && <p>{record.remaining} cibles restantes</p>}
            {top && (
              <p className="font-numeric">
                {references ? "Épaisseur simulée" : "Hauteur relative"} ·{" "}
                {mm(top[2])} mm
              </p>
            )}
            {contacts.length > 0 && (
              <p className="font-numeric">
                Erreur maximale aux points mesurés ·{" "}
                {mm(Math.max(...errors.map((v) => v ?? 0)))} mm
              </p>
            )}
            {gap > 0.01 && peak >= 0 && (
              <Button variant="outline" onClick={() => seek(peak)}>
                Écart à la droite · {mm(gap)} mm
              </Button>
            )}
            {!profile && (
              <p className="text-amber-200">
                Photo seule · aucun mouvement calculé
              </p>
            )}
          </div>
          <div className="rounded-xl border p-4">
            <p className="text-xs tracking-widest text-muted-foreground">
              {e.move ? kinds[e.move.kind].toUpperCase() : "REFUS"}
              {e.refinement ? " · AFFINAGE" : ""}
            </p>
            <h2 className="mb-2 text-lg">{e.label}</h2>
            {(e.refusal || e.fault) && (
              <p className="mb-2 text-orange-300">{e.refusal ?? e.fault}</p>
            )}
            <div className="grid gap-1 font-numeric text-xs">
              <p className="text-muted-foreground">
                X / Y / Z en mm · repère du plateau
              </p>
              <p className="text-amber-200">
                {profile ? "Cible" : "Estimation photo"} · {xyz(e.expected)}
              </p>
              {e.span !== undefined && (
                <p>Carré commun estimé · {mm(e.span)} mm de côté</p>
              )}
              {e.move && <p>Centre en fin d’étape · {xyz(e.at)}</p>}
              {e.contact && (
                <p className="text-emerald-300">
                  Surface estimée · {xyz(e.contact)}
                </p>
              )}
              {error !== null && <p>Écart à la référence · {mm(error)} mm</p>}
            </div>
          </div>
          <div className="max-h-56 overflow-y-auto rounded-xl border p-2">
            <p className="mb-1 px-2 text-xs text-muted-foreground">
              Accès direct aux refus et aux contacts
            </p>
            {[...noteworthy]
              .sort(
                (a, b) =>
                  Number(Boolean(events[a].contact)) -
                  Number(Boolean(events[b].contact))
              )
              .map((i) => (
                <div key={i}>
                  <Button
                    variant={i === index ? "secondary" : "ghost"}
                    className="w-full justify-start"
                    onClick={() => seek(i)}
                  >
                    <span className="font-numeric">{i + 1}</span>{" "}
                    {events[i].label}{" "}
                    <span className="ml-auto text-muted-foreground">
                      {eventLabel(events[i])}
                    </span>
                  </Button>
                </div>
              ))}
          </div>
        </aside>
      </div>
      <p className="mt-5 border-t py-4 text-sm text-muted-foreground">
        Les volumes montrent le décor de simulation. Seuls les points de contact
        sont observés. Les intervalles entre eux restent inconnus. Aucune
        trajectoire n’est validée pour la machine.
      </p>
    </>
  )
}

function Report() {
  const [scene, setScene] = useState(
    Math.max(
      0,
      recordings.findIndex(
        (r) =>
          r.title === new URLSearchParams(location.hash.slice(1)).get("scene")
      )
    )
  )
  return (
    <main className="mx-auto max-w-[1560px] px-4 py-6 sm:px-8">
      <header className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs tracking-widest text-sky-300">
            OPENSPINDLE / SIMULATION HORS MACHINE
          </p>
          <h1 className="mt-1 text-3xl">Palpage adaptatif</h1>
        </div>
        <Select
          value={scene}
          onValueChange={(v) => setScene(v ?? 0)}
          items={recordings.map((r, i) => ({ label: r.title, value: i }))}
        >
          <SelectTrigger aria-label="Scène" className="w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {recordings.map((r, i) => (
                <SelectItem key={r.title} value={i}>
                  {r.title}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </header>
      <Replay key={scene} record={recordings[scene]} />
    </main>
  )
}
createRoot(document.getElementById("root")!).render(<Report />)
