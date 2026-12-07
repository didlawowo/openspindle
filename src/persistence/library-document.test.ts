import { expect, test, vi } from "vitest"
import type { Stock } from "@/domain/stock/stock"
import { fakeHost } from "@/test/harness"
import { libraryRepository } from "./library-document"

const stock: Stock = {
  id: "aluminium",
  name: "Aluminium",
  material: "Metal",
  width: 150,
  depth: 100,
  height: 5,
  color: "#888888",
}
const data = {
  tools: [],
  stocks: [stock],
  defaultToolId: null,
  defaultStockId: stock.id,
}

test("version one of the stock library restores unchanged", async () => {
  const storage = fakeHost().storage
  vi.mocked(storage.read).mockResolvedValue(
    JSON.stringify({ version: 1, data })
  )
  expect(await libraryRepository(storage).load()).toEqual({
    status: "loaded",
    value: data,
    issues: [],
  })
})

test("version two stores and restores the cut-outs", async () => {
  const shaped = {
    ...data,
    stocks: [
      {
        ...stock,
        cutouts: [{ x: 30, y: 20, width: 120, depth: 80 }],
      },
    ],
  }
  const storage = fakeHost().storage
  const repository = libraryRepository(storage)
  await repository.save(shaped)
  const saved = JSON.stringify({ version: 2, data: shaped })
  expect(storage.write).toHaveBeenCalledWith("library", saved)
  vi.mocked(storage.read).mockResolvedValue(saved)
  expect(await repository.load()).toEqual({
    status: "loaded",
    value: shaped,
    issues: [],
  })
})
