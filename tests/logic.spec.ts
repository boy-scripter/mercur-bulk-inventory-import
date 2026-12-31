import { describe, expect, it } from "vitest"
import { MAX_FILLED_ROWS } from "../src/lib/constants"
import { parseCsv, toCsv } from "../src/lib/csv"
import { type PlanOptions, type SellerStock, type StockItem, planImport } from "../src/lib/plan-import"
import { settleTargets } from "../src/lib/settle-targets"
import { StockFileError, readStockFile } from "../src/lib/read-stock-file"

const HEADER = "sku,location_id,quantity"
const item = (id: string, levels: Record<string, [stocked: number, reserved: number]> = {}): StockItem => ({
  offer_id: `offer-${id}`,
  inventory_item_id: id,
  is_tracked: true,
  levels: new Map(Object.entries(levels).map(([key, [stocked, reserved]]) => [key, { stocked, reserved }])),
})
const stock: SellerStock = {
  items: new Map([
    ["A", item("i1", { L1: [10, 4] })],
    ["A-ALIAS", item("i1", { L1: [10, 4] })],
    ["SHORT", item("i2", { L1: [2, 6] })],
    ["KIT", null],
    ["NEW", { ...item("new"), inventory_item_id: null }],
    ["NEW2", { ...item("new2"), inventory_item_id: null }],
  ]),
  locations: new Map([["L1", "Delhi"], ["L2", "Pune"]]),
}
const plan = (body: string, mode: "set" | "add" = "set", from = stock, options: Partial<PlanOptions> = {}) =>
  planImport(readStockFile(`${HEADER}\n${body}`), { mode, location_id: null, can_create_items: true, ...options }, from)

describe("csv", () => {
  it("round-trips commas, quotes, line breaks and formula-like SKUs", () => {
    const values = ['a,"b"', "x\ny", "-10", "=1+1", "plain"]
    const [, record] = parseCsv(`\uFEFF${toCsv(["a", "b", "c", "d", "e"], [values])}`)
    expect(record?.cells).toEqual(values)
  })
  it("reports file lines after a multi-line cell and skips empty lines", () => {
    expect(parseCsv('a\r\n"x\ny"\r\n,,\r\nz').map(({ line }) => line)).toEqual([1, 2, 5])
  })
  it("rejects an unclosed quote", () => {
    expect(() => readStockFile(`${HEADER}\n"A,L1,5`)).toThrow(StockFileError)
  })
})

describe("readStockFile", () => {
  it("finds columns by name in any order and ignores the others and blank quantities", () => {
    const file = readStockFile('Quantity,product,SKU,location_id\n5,"Shirt, red",A,L1\n,Hat,B,L1')
    expect(file).toEqual({ rows: [{ line: 2, sku: "A", location_id: "L1", quantity: 5 }], skipped: [] })
  })
  it.each(["-1", "1.5", "1e3", "abc", "9999999999"])("skips quantity %s", (quantity) => {
    expect(readStockFile(`${HEADER}\nA,L1,${quantity}`).skipped).toHaveLength(1)
  })
  it("skips a row shifted by an unquoted comma", () => {
    expect(readStockFile(`${HEADER}\nA,L1,5,9`).skipped[0]?.reason).toContain("more values")
  })
  it("rejects missing columns, an unfilled file and too many rows", () => {
    expect(() => readStockFile("sku;location_id;quantity\nA;L1;5")).toThrow(/columns/)
    expect(() => readStockFile("")).toThrow(/columns/)
    expect(() => readStockFile(`${HEADER}\nA,L1,`)).toThrow(/No row/)
    const rows = (count: number) => `${HEADER}\n${"A,L1,1\n".repeat(count)}`
    expect(readStockFile(rows(MAX_FILLED_ROWS)).rows).toHaveLength(MAX_FILLED_ROWS)
    expect(() => readStockFile(rows(MAX_FILLED_ROWS + 1))).toThrow(/limit/)
  })
})

describe("planImport", () => {
  it("sets or adds", () => {
    expect(plan("A,L1,25").changes[0]).toMatchObject({ current: 10, next: 25, action: "update" })
    expect(plan("A,L1,25", "add").changes[0]).toMatchObject({ current: 10, next: 35, action: "update" })
    expect(plan("A,L2,3", "add").changes[0]).toMatchObject({ current: null, next: 3, action: "create" })
    expect(plan("A,L1,10").changes[0]?.action).toBe("unchanged")
    expect(plan("A,L1,0", "add").changes[0]?.action).toBe("unchanged")
  })
  it("keeps reserved units, but allows raising stock that is already short", () => {
    expect(plan("A,L1,3").skipped[0]?.reason).toContain("4 units are reserved")
    expect(plan("A,L1,4").changes).toHaveLength(1)
    expect(plan("SHORT,L1,5").changes).toHaveLength(1)
    expect(plan("SHORT,L1,1").skipped).toHaveLength(1)
  })
  it("skips unknown SKUs, kits, foreign locations and repeats while keeping good rows", () => {
    const result = plan("NOPE,L1,1\nKIT,L1,1\nA,L9,1\nA,L1,20\nA-ALIAS,L1,30\nA,L1,x")
    expect(result.changes.map(({ line }) => line)).toEqual([5])
    expect(result.skipped.map(({ line }) => line)).toEqual([2, 3, 4, 6, 7])
    expect(result.skipped[3]?.reason).toContain("line 5")
  })
  it("creates a missing stock item, unless the member may not edit offers", () => {
    const { changes, skipped } = plan("NEW,L1,5\nNEW,L2,6\nNEW2,L1,7\nNEW,L1,8", "add")
    expect(changes.map(({ creates_item, action, next }) => [creates_item, action, next])).toEqual([
      [true, "create", 5],
      [true, "create", 6],
      [true, "create", 7],
    ])
    expect(skipped[0]?.reason).toContain("line 2")
    const limited = plan("NEW,L1,5\nA,L1,20", "set", stock, { can_create_items: false })
    expect(limited.skipped[0]?.reason).toContain("permission")
    expect(limited.changes).toHaveLength(1)
  })
  it("uses the chosen location and never moves a row that names another one", () => {
    const { changes, skipped } = plan("A,,20\nSHORT,L2,3\nNEW,L1,1", "set", stock, { location_id: "L2" })
    expect(changes.map(({ sku, location_id }) => [sku, location_id])).toEqual([["A", "L2"], ["SHORT", "L2"]])
    expect(skipped[0]?.reason).toBe("Row is for Delhi, not for the location you chose")
  })
  it("fills in an empty location only when there is one", () => {
    expect(plan("A,,20").skipped[0]?.reason).toBe("Location is missing")
    const single: SellerStock = { ...stock, locations: new Map([["L1", "Delhi"]]) }
    expect(plan("A,,20", "set", single).changes[0]?.location_id).toBe("L1")
  })
})

describe("settleTargets", () => {
  const target = (sku: string, before: number | null, after: number) => ({ line: 2, sku, location_id: "loc", lock_key: sku, before, after })
  const stockOf = (levels: Record<string, number | null>): SellerStock => ({
    locations: new Map([["loc", "Main"]]),
    items: new Map(
      Object.entries(levels).map(([sku, stocked]) => [
        sku,
        {
          offer_id: `offer_${sku}`,
          inventory_item_id: `item_${sku}`,
          is_tracked: true,
          levels: new Map(stocked === null ? [] : [["loc", { stocked, reserved: 0 }]]),
        },
      ])
    ),
  })

  it("tells saved, not saved and unclear rows apart", () => {
    const targets = [target("SAVED", 10, 15), target("NOT", 10, 15), target("MOVED", 10, 15), target("NEW", null, 0), target("NEW-NOT", null, 5), target("GONE", 3, 5)]
    const result = settleTargets(targets, stockOf({ SAVED: 15, NOT: 10, MOVED: 14, NEW: 0, "NEW-NOT": null }))
    const skus = (rows: readonly { readonly sku: string }[]) => rows.map(({ sku }) => sku)
    expect(skus(result.saved)).toEqual(["SAVED", "NEW"])
    expect(skus(result.notSaved)).toEqual(["NOT", "NEW-NOT"])
    expect(skus(result.unclear)).toEqual(["MOVED", "GONE"])
  })
})
