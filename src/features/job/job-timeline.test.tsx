import { fireEvent, render, screen } from "@testing-library/react"
import { expect, test, vi } from "vitest"
import { FrameStore } from "@/app/job/frame"
import { i18n } from "@/i18n/renderer"
import { etaText, JobTimelineBar } from "./job-timeline"
import type { JobTimeline } from "./use-job-timeline"

test("distinguishes preview and remaining time, including the hour boundary and tool changes", () => {
  const t = i18n.getFixedT("en", "job")
  const format = (seconds: number, toolChanges: number, remaining: boolean) =>
    etaText({ seconds, toolChanges, remaining }, t)
  expect(format(61, 0, true)).toBe("1:01 left")
  expect(format(3599.5, 1, false)).toBe("1:00 h + 1 tool change")
  expect(format(3900, 2, true)).toBe("1:05 h left + 2 tool changes")
  expect(format(-1, 0, false)).toBe("0:00")
})

test("offers to return to the job only when the cursor has left its target", () => {
  const timeline: JobTimeline = {
    timeline: { steps: [], ticks: [], probePoints: 0 },
    cursor: 0,
    line: 0,
    tool: null,
    eta: null,
    frames: new FrameStore(),
    playing: false,
    speed: 1,
    target: null,
    following: false,
    live: false,
    seek: vi.fn(),
    seekLine: vi.fn(),
    togglePlay: vi.fn(),
    setSpeed: vi.fn(),
    follow: vi.fn(),
  }
  const bar = () => <JobTimelineBar timeline={timeline} details={null} />
  const { rerender } = render(bar())
  expect(screen.getByText("Toolpath preview")).toBeInTheDocument()
  expect(screen.queryByText(/^Back to/)).not.toBeInTheDocument()
  for (const active of [true, false]) {
    const target = { jobId: "job", line: 5, active }
    const eta = { seconds: 5, remaining: true, toolChanges: 0 }
    const show = (following: boolean) =>
      rerender(
        <JobTimelineBar
          timeline={{ ...timeline, target, following, eta }}
          details={null}
        />
      )
    show(false)
    expect(screen.getByText("Toolpath preview · 0:05 left")).toBeInTheDocument()
    fireEvent.click(
      screen.getByText(active ? "Back to live" : "Back to job position")
    )
    show(true)
    expect(
      screen.getByText(
        active ? "Live position · 0:05 left" : "End of job · 0:05 left"
      )
    ).toBeInTheDocument()
    expect(screen.queryByText(/^Back to/)).not.toBeInTheDocument()
  }
  expect(timeline.follow).toHaveBeenCalledTimes(2)
})
