import { fixtureSolids } from "@/domain/fixtures/solids"
import { stockBox } from "@/domain/plate/bed-conflicts"
import type { Plate } from "@/domain/plate/plate"
import type { OperationReach } from "@/domain/probing/tasks/origin/reach"
import { surveyReport } from "@/domain/probing/survey"
import type { Survey } from "@/domain/probing/survey"

/** Separate design geometry from trigger coordinates. No registration is inferred across jobs. */
export function surveyContext(
  plates: readonly Plate[],
  selected: Plate,
  hazards: readonly OperationReach[],
  survey: Survey | undefined
) {
  return {
    schema: "openspindle.survey.v1",
    motionAuthorized: false,
    selected: selected.id,
    currentDesign: {
      frame: "bed",
      units: "mm",
      measured: false,
      plates: plates.map((plate) => ({
        id: plate.id,
        stock: stockBox(plate),
        cutoutsFromStockMinimum: plate.setup.stock?.cutouts ?? [],
        fixtures: fixtureSolids(plate.setup.fixtures).map(
          ({ min, max, footprint }) => ({ min, max, footprint })
        ),
      })),
      outsideCornerWarnings: hazards.map(
        ({ operationId, hazards: findings }) => ({
          operationId,
          hazards: findings.map((h) => ({
            kind: h.kind,
            at: h.at,
            blocking: h.blocking,
          })),
        })
      ),
    },
    historicalReport: survey ? surveyReport(survey) : null,
  }
}
