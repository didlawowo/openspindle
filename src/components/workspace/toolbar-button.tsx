import { useId } from "react"
import type { ComponentProps, ReactElement } from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Toggle } from "@/components/ui/toggle"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"

type ToolbarControlProps = {
  /** The control's visible and accessible name. */
  label: string
  /** What the control does. */
  description: string
}

/**
 * The tooltip of a toolbar control: what it does or why it is unavailable.
 * Disabled controls receive no pointer or focus events, so the reason lives on a focusable
 * wrapper.
 */
function ToolbarTooltip({
  id,
  label,
  text,
  unavailable,
  control,
}: {
  id: string
  label: string
  text: string
  unavailable: boolean
  control: ReactElement
}) {
  const { t } = useTranslation("common")
  const trigger = unavailable ? (
    <TooltipTrigger
      delay={200}
      closeOnClick={false}
      render={
        <span
          className="inline-flex shrink-0"
          role="group"
          aria-label={t("unavailable", { label })}
          aria-describedby={id}
          tabIndex={0}
        />
      }
    >
      {control}
    </TooltipTrigger>
  ) : (
    <TooltipTrigger delay={200} render={control} />
  )
  return (
    <Tooltip>
      {trigger}
      <TooltipContent id={id} side="bottom" sideOffset={8}>
        {text}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * A labelled toolbar button; hovering or focusing it shows what it does or why it is
 * unavailable.
 */
export function ToolbarButton({
  label,
  description,
  children,
  reason = null,
  ...props
}: ComponentProps<typeof Button> &
  ToolbarControlProps & {
    /** Why the button is unavailable; null (the default) when it is available. */
    reason?: string | null
  }) {
  const id = useId()
  return (
    <ToolbarTooltip
      id={id}
      label={label}
      text={reason ?? description}
      unavailable={reason !== null}
      control={
        <Button
          variant="ghost"
          size="lg"
          {...props}
          aria-label={label}
          disabled={reason !== null}
          aria-describedby={id}
        >
          {children}
          <span className="font-sans">{label}</span>
        </Button>
      }
    />
  )
}

/**
 * A labelled toolbar toggle, the height of a toolbar button; hovering or focusing it shows
 * what it does or why it is unavailable.
 */
export function ToolbarToggle({
  label,
  description,
  children,
  reason,
  ...props
}: ComponentProps<typeof Toggle> &
  ToolbarControlProps & {
    /** Why the toggle is unavailable; null when it is available. */
    reason: string | null
  }) {
  const id = useId()
  return (
    <ToolbarTooltip
      id={id}
      label={label}
      text={reason ?? description}
      unavailable={reason !== null}
      control={
        <Toggle
          size="lg"
          className="shrink-0"
          {...props}
          aria-label={label}
          disabled={reason !== null}
          aria-describedby={id}
        >
          {children}
          <span className="font-sans">{label}</span>
        </Toggle>
      }
    />
  )
}
