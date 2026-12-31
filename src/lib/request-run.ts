import type { MedusaContainer } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import { IMPORT_REQUESTED_EVENT } from "./constants"

export interface ImportRequestedEvent {
  readonly seller_id: string
}

/** Asks for a worker. Safe to call too often: a worker that finds nothing to do just stops. */
export async function requestRun(container: MedusaContainer, sellerId: string, delaySeconds = 0): Promise<void> {
  const data: ImportRequestedEvent = { seller_id: sellerId }
  await container
    .resolve(Modules.EVENT_BUS)
    .emit({ name: IMPORT_REQUESTED_EVENT, data }, delaySeconds > 0 ? { delay: Math.ceil(delaySeconds * 1000) } : {})
}
