import { createFileRoute } from "@tanstack/react-router"
import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, test, vi } from "vitest"
import { PanelPage } from "@/features/panel/panel-page"
import { Route } from "@/routes/_workspace/panel"
import { renderWithProviders } from "@/test/harness"
import { WorkspaceTabs } from "./workspace-tabs"

const navigate = vi.fn()
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const router = await importOriginal<typeof import("@tanstack/react-router")>()
  return {
    ...router,
    createFileRoute: vi.fn(router.createFileRoute),
    useLocation: () => "prepare",
    useNavigate: () => navigate,
  }
})

test("the Panel tab opens the workspace route registered for PanelPage", async () => {
  renderWithProviders(<WorkspaceTabs />)
  await userEvent.click(screen.getByRole("tab", { name: "Panel" }))
  expect(navigate).toHaveBeenCalledWith({ to: "/panel" })
  expect(createFileRoute).toHaveBeenCalledWith("/_workspace/panel")
  expect(Route.options.component).toBe(PanelPage)
})
