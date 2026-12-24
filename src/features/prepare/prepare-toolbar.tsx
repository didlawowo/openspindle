import { useTranslation } from "react-i18next"
import {
  History,
  Camera,
  CircleStop,
  CircuitBoard,
  Crosshair,
  ScanSearch,
  Settings2,
  ShieldCheck,
} from "lucide-react"
import { Card } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { TooltipProvider } from "@/components/ui/tooltip"
import {
  ToolbarButton,
  ToolbarToggle,
} from "@/components/workspace/toolbar-button"
import {
  selectedPlate,
  useWorkspace,
  useWorkspaceStore,
} from "@/app/workspace/workspace-context"
import {
  useBedPiecesReason,
  useOfferBedPieces,
} from "@/features/bed-photo/bed-pieces-dialog"
import { usePhotographBed } from "@/features/bed-photo/use-photograph-bed"
import { checkPlateDesignRules } from "@/features/design-rules/design-rule-check"
import { openDialog } from "@/features/shell/dialogs"
import {
  useProbingDescription,
  useProbingReason,
} from "./add-operation/probing-picker"
import { ArrangeTools } from "./arrange/arrange-tools"

/**
 * Named tools over the viewer, with descriptions or unavailable reasons on hover: moving and
 * locking the selection, Probing and PCB, photographing the bed and taking its stock from the photo, checking
 * design rules and workspace settings.
 */
export function PrepareToolbar({
  surveyOpen = false,
  onSurvey,
}: { surveyOpen?: boolean; onSurvey?: (open: boolean) => void } = {}) {
  const { t } = useTranslation("prepare")
  const probingDescription = useProbingDescription()
  const probingReason = useProbingReason()
  const workspace = useWorkspaceStore()
  const hasPlate = useWorkspace((state) => selectedPlate(state) !== null)
  const photo = usePhotographBed()
  useOfferBedPieces()
  const piecesReason = useBedPiecesReason()
  return (
    <Card
      size="sm"
      className="absolute top-4 left-1/2 z-10 max-w-[calc(100%-140px)] -translate-x-1/2 p-1"
    >
      <TooltipProvider>
        {/* Scrolls sideways only: a pressed button sinks, which would show a vertical scrollbar. */}
        <div
          className="flex items-center gap-1 overflow-x-auto overflow-y-hidden"
          role="toolbar"
          aria-label={t("toolbar.ariaLabel")}
        >
          <ArrangeTools />
          <Separator orientation="vertical" />
          <ToolbarButton
            label={t("toolbar.probing")}
            description={probingDescription}
            reason={probingReason}
            onClick={() => openDialog({ kind: "probing" })}
          >
            <Crosshair data-icon="inline-start" />
          </ToolbarButton>
          {onSurvey && (
            <ToolbarToggle
              label={t("survey.title")}
              description={t("survey.description")}
              reason={null}
              pressed={surveyOpen}
              onPressedChange={onSurvey}
            >
              <History data-icon="inline-start" />
            </ToolbarToggle>
          )}
          <ToolbarButton
            label={t("toolbar.pcb")}
            description={t("toolbar.pcbDescription")}
            onClick={() => openDialog({ kind: "add-operation", preset: "pcb" })}
          >
            <CircuitBoard data-icon="inline-start" />
          </ToolbarButton>
          <ToolbarButton
            label={
              photo.shooting
                ? t("toolbar.stopPhotographing")
                : t("toolbar.photographBed")
            }
            description={t("toolbar.photographBedDescription")}
            reason={photo.reason}
            onClick={photo.run}
          >
            {photo.shooting ? (
              <CircleStop data-icon="inline-start" />
            ) : (
              <Camera data-icon="inline-start" />
            )}
          </ToolbarButton>
          <ToolbarButton
            label={t("toolbar.addPieces")}
            description={t("toolbar.addPiecesDescription")}
            reason={piecesReason}
            onClick={() => openDialog({ kind: "bed-pieces" })}
          >
            <ScanSearch data-icon="inline-start" />
          </ToolbarButton>
          <Separator orientation="vertical" />
          <ToolbarButton
            label={t("toolbar.checkDesignRules")}
            description={t("toolbar.checkDesignRulesDescription")}
            reason={hasPlate ? null : t("toolbar.noPlateToCheck")}
            onClick={() => checkPlateDesignRules(workspace.state)}
          >
            <ShieldCheck data-icon="inline-start" />
          </ToolbarButton>
          <ToolbarButton
            label={t("toolbar.workspaceSettings")}
            description={t("toolbar.workspaceSettingsDescription")}
            onClick={() => openDialog({ kind: "workspace-settings" })}
          >
            <Settings2 data-icon="inline-start" />
          </ToolbarButton>
        </div>
      </TooltipProvider>
    </Card>
  )
}
