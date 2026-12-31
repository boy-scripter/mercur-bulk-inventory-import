import type { SellerStock } from "./plan-import"

/** What one row was about to change, written down before the change itself. */
export interface BatchTarget {
  readonly line: number
  readonly sku: string
  readonly location_id: string
  readonly lock_key: string
  /** Null when the SKU was not stocked at the location. */
  readonly before: number | null
  readonly after: number
}

export interface SettledTargets {
  readonly saved: readonly BatchTarget[]
  readonly notSaved: readonly BatchTarget[]
  /** Stock is neither the old nor the new number, so something else changed it as well. */
  readonly unclear: readonly BatchTarget[]
}

/** Finds out which rows of an interrupted batch reached the database, by comparing stock with the noted numbers. */
export function settleTargets(targets: readonly BatchTarget[], stock: SellerStock): SettledTargets {
  const saved: BatchTarget[] = []
  const notSaved: BatchTarget[] = []
  const unclear: BatchTarget[] = []
  for (const target of targets) {
    const current = stock.items.get(target.sku)?.levels.get(target.location_id)?.stocked ?? null
    if (current === target.after) saved.push(target)
    else if (current === target.before) notSaved.push(target)
    else unclear.push(target)
  }
  return { saved, notSaved, unclear }
}
