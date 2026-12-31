import type { ImportChangeDto, ImportMode, SkippedRowDto } from "./api-types"
import { MAX_QUANTITY } from "./constants"
import type { StockFile, StockRow } from "./read-stock-file"

export interface StockLevel {
  readonly stocked: number
  readonly reserved: number
}

export interface StockItem {
  readonly offer_id: string
  /** Null when the offer has no stock item yet. */
  readonly inventory_item_id: string | null
  readonly is_tracked: boolean
  /** By location id. */
  readonly levels: ReadonlyMap<string, StockLevel>
}

/** Everything a vendor may change. Data of other vendors must never be put in here. */
export interface SellerStock {
  /** By offer SKU. Null when stock cannot be set through one SKU, such as a kit, or the stock item is not the vendor's. */
  readonly items: ReadonlyMap<string, StockItem | null>
  /** Location names by id. */
  readonly locations: ReadonlyMap<string, string>
}

export interface PlanOptions {
  readonly mode: ImportMode
  /** The location the vendor chose, or null when each row names its own. */
  readonly location_id: string | null
  /** Linking a new stock item changes the offer, which not every member may do. */
  readonly can_create_items: boolean
}

export interface PlannedChange extends ImportChangeDto {
  readonly offer_id: string
  readonly inventory_item_id: string | null
  readonly location_id: string
}

export interface ImportPlan {
  readonly changes: readonly PlannedChange[]
  readonly skipped: readonly SkippedRowDto[]
}

type LocationResult =
  | { readonly kind: "found"; readonly id: string; readonly name: string }
  | { readonly kind: "skip"; readonly reason: string }

type RowResult =
  | { readonly kind: "change"; readonly change: PlannedChange }
  | { readonly kind: "skip"; readonly reason: string }

const skip = (reason: string) => ({ kind: "skip", reason }) as const

function getAction(current: number | null, next: number): PlannedChange["action"] {
  if (current === null) return "create"
  return current === next ? "unchanged" : "update"
}

/** A row without a location is clear only when the vendor chose one or has exactly one. */
function resolveLocation(row: StockRow, chosenId: string | null, stock: SellerStock): LocationResult {
  const [onlyId, ...others] = stock.locations.keys()
  const defaultId = chosenId ?? (others.length === 0 ? onlyId : undefined)
  const id = row.location_id || defaultId
  if (!id) return skip("Location is missing")

  const name = stock.locations.get(id)
  if (name === undefined) return skip("Location was not found in your locations")
  // Never moved to the chosen location silently: the file may be the one meant for another store.
  if (chosenId !== null && id !== chosenId) return skip(`Row is for ${name}, not for the location you chose`)
  return { kind: "found", id, name }
}

function planRow(row: StockRow, { mode, location_id, can_create_items }: PlanOptions, stock: SellerStock): RowResult {
  const item = stock.items.get(row.sku)
  if (item === undefined) return skip("SKU was not found in your offers")
  if (item === null) return skip("Stock of this offer cannot be changed here: it is a kit or pack, or its stock item is not linked to your store")

  const createsItem = item.inventory_item_id === null
  if (createsItem && !can_create_items) return skip("This SKU has no stock item yet. Creating one needs permission to edit offers")

  const location = resolveLocation(row, location_id, stock)
  if (location.kind === "skip") return location

  const level = item.levels.get(location.id)
  const current = level?.stocked ?? null
  const next = mode === "add" ? (current ?? 0) + row.quantity : row.quantity
  if (next > MAX_QUANTITY) return skip(`New stock cannot be more than ${MAX_QUANTITY}`)

  // Raising stock that is already short is still an improvement, so only a decrease is refused.
  const isBelowReserved = level !== undefined && next < level.reserved && next < level.stocked
  if (isBelowReserved) return skip(`${level.reserved} units are reserved for open orders. Enter ${level.reserved} or more`)

  return {
    kind: "change",
    change: {
      line: row.line,
      sku: row.sku,
      location_name: location.name,
      quantity: row.quantity,
      current,
      next,
      action: getAction(current, next),
      creates_item: createsItem,
      is_tracked: item.is_tracked,
      offer_id: item.offer_id,
      inventory_item_id: item.inventory_item_id,
      location_id: location.id,
    },
  }
}

/** Decides what each row does. Pure, so the preview and the import can never follow different rules. */
export function planImport(file: StockFile, options: PlanOptions, stock: SellerStock): ImportPlan {
  const changes: PlannedChange[] = []
  const skipped: SkippedRowDto[] = [...file.skipped]
  const lineByLevel = new Map<string, number>()

  for (const row of file.rows) {
    const result = planRow(row, options, stock)
    const addSkipped = (reason: string): void => {
      skipped.push({ line: row.line, sku: row.sku, location_id: row.location_id, quantity: String(row.quantity), reason })
    }
    if (result.kind === "skip") {
      addSkipped(result.reason)
      continue
    }

    // Two SKUs can share one stock item, so the item is compared and not the SKU.
    const levelKey = `${result.change.inventory_item_id ?? result.change.offer_id}|${result.change.location_id}`
    const earlierLine = lineByLevel.get(levelKey)
    if (earlierLine !== undefined) {
      addSkipped(`Repeats the stock item and location of line ${earlierLine}`)
      continue
    }
    lineByLevel.set(levelKey, row.line)
    changes.push(result.change)
  }

  return { changes, skipped: skipped.sort((a, b) => a.line - b.line) }
}
