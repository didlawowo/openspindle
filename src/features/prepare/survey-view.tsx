import { useWorkspace } from "@/app/workspace/workspace-context"
import { useProbeReach } from "@/features/job/use-probe-reach"
import { reachProblem } from "@/features/job/run-checklist"
import type { Plate } from "@/domain/plate/plate"
import { activePlate } from "@/domain/plate/active"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { surveyContext } from "./survey-context"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from "@/components/ui/card"
import { Slider } from "@/components/ui/slider"
import { Toggle } from "@/components/ui/toggle"
import { dimensions } from "@/domain/probing/survey"
import type { Survey } from "@/domain/probing/survey"
import { formatMillimetres as mm } from "@/domain/geometry/millimetres"

type Point = [number, number, number]

/** Orthographic projection with one scale for the entire replay, including the hidden future. */
function Cloud({ points, step }: { points: Point[]; step: number }) {
  const { t } = useTranslation("prepare")
  const [yaw, turn] = useState(30)
  const [pitch, tilt] = useState(40)
  const a = (yaw * Math.PI) / 180,
    b = (pitch * Math.PI) / 180
  const project = ([x, y, z]: Point) => [
    x * Math.cos(a) - y * Math.sin(a),
    -(x * Math.sin(a) + y * Math.cos(a)) * Math.sin(b) - z * Math.cos(b),
  ]
  const projected = points.map(project)
  const bounds = [0, 1].map((axis) => {
    const values = projected.map((p) => p[axis])
    const min = Math.min(...values),
      max = Math.max(...values)
    return { mid: (min + max) / 2, range: max - min }
  })
  const scale = Math.min(
    270 / Math.max(1, bounds[0].range),
    132 / Math.max(1, bounds[1].range)
  )
  const x = (n: number) => 150 + (n - bounds[0].mid) * scale
  const y = (n: number) => 80 + (n - bounds[1].mid) * scale
  return (
    <>
      <svg
        viewBox="0 0 300 160"
        role="img"
        aria-label={t("survey.title")}
        className="w-full bg-muted"
      >
        {(["X", "Y", "Z"] as const).map((label, i) => {
          const [u, v] = project([
            Number(i === 0),
            Number(i === 1),
            Number(i === 2),
          ])
          return (
            <g key={label} transform="translate(24 136)">
              <line stroke="currentColor" x2={u * 14} y2={v * 14} />
              <text
                x={u * 19}
                y={v * 19}
                textAnchor="middle"
                dominantBaseline="middle"
                fill="currentColor"
                fontSize="9"
              >
                {label}
              </text>
            </g>
          )
        })}
        {projected.slice(0, step + 1).map(([u, v], i) => (
          <circle
            key={i}
            cx={x(u)}
            cy={y(v)}
            r={i === step ? 5 : 3}
            className={
              i === step
                ? "fill-primary stroke-background"
                : "fill-muted-foreground"
            }
          />
        ))}
      </svg>
      <div className="flex gap-3">
        <Slider
          thumbProps={{ "aria-label": t("survey.yaw") }}
          min={-180}
          max={180}
          value={[yaw]}
          onValueChange={(v) => turn(typeof v === "number" ? v : v[0])}
        />
        <Slider
          thumbProps={{ "aria-label": t("survey.pitch") }}
          min={-90}
          max={90}
          value={[pitch]}
          onValueChange={(v) => tilt(typeof v === "number" ? v : v[0])}
        />
      </div>
    </>
  )
}

/** Diagnostic only. Two diametral spans cannot calibrate angle-dependent error. */
function Ring({
  size,
  ball,
}: {
  size: readonly [number, number]
  ball: number
}) {
  const { t } = useTranslation("prepare")
  const [value, setValue] = useState("")
  const diameters = size.map((span) => Number(value) - span + ball)
  return (
    <Field>
      <FieldLabel htmlFor="ring-reference">{t("survey.ring")}</FieldLabel>
      <Input
        id="ring-reference"
        type="number"
        step="any"
        min={0}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      {value && (
        <p>
          {diameters.every(
            (d) => Number.isFinite(d) && d > 0 && d < Number(value)
          )
            ? t("survey.effective", {
                x: mm(diameters[0]),
                y: mm(diameters[1]),
              })
            : t("survey.invalid")}
        </p>
      )}
    </Field>
  )
}

function Replay({ survey }: { survey: Survey }) {
  const { t } = useTranslation("prepare")
  const events = survey.groups.flatMap((g) =>
    g.points.map((point, index) => ({ g, point, index }))
  )
  const [step, seek] = useState(events.length - 1)
  const [raw, setRaw] = useState(true)
  const event = events.at(step)
  if (!event) return <p>{t("survey.empty")}</p>
  const { g, point, index } = event
  const at = g.times?.[index] ?? g.at
  const calculated =
    index === g.points.length - 1 ? dimensions(survey, g) : null
  return (
    <>
      <Cloud points={events.map((e) => e.point)} step={step} />
      <div className="flex items-center gap-3">
        <span className="font-numeric">
          {step + 1}/{events.length}
        </span>
        <Slider
          thumbProps={{ "aria-label": t("survey.step") }}
          max={Math.max(events.length - 1, 1)}
          disabled={events.length === 1}
          value={[step]}
          onValueChange={(v) => seek(typeof v === "number" ? v : v[0])}
        />
      </div>
      <div className="font-numeric">
        <p>
          {t("survey.machine")} · {point.map(mm).join(" / ")} mm
        </p>
        <p>
          {g.times ? t("survey.step") : t("survey.first")} ·{" "}
          {new Date(at).toISOString()} · L{g.line ?? "–"}
        </p>
        <p>
          {g.routine
            ? t(`survey.${g.routine.params.routine}`)
            : t("survey.unmatched")}{" "}
          · Ø {g.routine?.diameter ?? "–"} mm
        </p>
        {!raw && calculated && (
          <div>
            <p>
              {t("survey.origin")} ·{" "}
              {calculated.origin
                .map((v) => (v === null ? "–" : mm(v)))
                .join(" / ")}{" "}
              mm
            </p>
            {g.routine?.params.routine === "pocket-center" &&
              g.routine.diameter &&
              calculated.size[0] !== null &&
              calculated.size[1] !== null && (
                <Ring
                  key={step}
                  size={[calculated.size[0], calculated.size[1]]}
                  ball={g.routine.diameter}
                />
              )}
            {calculated.size.some((v) => v !== null) && (
              <p>
                {t("survey.size")} ·{" "}
                {calculated.size
                  .map((v) => (v === null ? "–" : mm(v)))
                  .join(" / ")}{" "}
                mm
              </p>
            )}
          </div>
        )}
      </div>
      <Toggle variant="outline" pressed={raw} onPressedChange={setRaw}>
        {t("survey.raw")}
      </Toggle>
    </>
  )
}

export function SurveyView({ plate }: { plate: Plate }) {
  const history = plate.surveys ?? []
  const plates = useWorkspace((state) => state.plates)
  const hazards = useProbeReach(activePlate(plate))
  const { t: jobText } = useTranslation("job")
  const { t } = useTranslation("prepare")
  const [run, select] = useState(0)
  const survey = history.at(run)
  const copy = () =>
    void navigator.clipboard
      .writeText(
        JSON.stringify(surveyContext(plates, plate, hazards, survey), null, 2)
      )
      .then(
        () => toast.success(t("survey.copied")),
        () => toast.error(t("survey.error"))
      )
  return (
    <Card
      size="sm"
      className="absolute top-20 right-4 z-10 max-h-[calc(100%-6rem)] w-88 max-w-full overflow-y-auto"
    >
      <CardHeader>
        <CardTitle>
          {t("survey.title")} {survey && t(`survey.${survey.source}`)}
        </CardTitle>
        <CardDescription>
          {survey ? (
            <>
              {new Date(survey.started).toLocaleString()} ·{" "}
              {t(`survey.${survey.outcome}`)}
            </>
          ) : (
            t("survey.empty")
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p>
          {t("survey.preflight", {
            count: hazards.reduce((n, r) => n + r.hazards.length, 0),
          })}
        </p>
        {hazards.flatMap((r) =>
          r.hazards.map((h, i) => (
            <p key={r.operationId + i} className="text-destructive">
              {reachProblem(plate, r, h, jobText)}
            </p>
          ))
        )}
        {survey?.fault && <p className="text-destructive">{survey.fault}</p>}
        {survey && <Replay key={survey.run} survey={survey} />}
      </CardContent>
      <CardFooter className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={run >= history.length - 1}
          onClick={() => select(run + 1)}
        >
          {t("survey.older")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!run}
          onClick={() => select(run - 1)}
        >
          {t("survey.newer")}
        </Button>
        <Button size="sm" onClick={copy}>
          {t("survey.copy")}
        </Button>
      </CardFooter>
    </Card>
  )
}
