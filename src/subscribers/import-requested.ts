import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { IMPORT_REQUESTED_EVENT } from "../lib/constants"
import type { ImportRequestedEvent } from "../lib/request-run"
import { runImports } from "../lib/run-imports"

/**
 * Starts the worker without waiting for it. The Redis event bus would otherwise hold back other events until
 * the whole file is saved. The queue is in the database, so nothing is lost when the server stops.
 */
export default async function importRequestedHandler({ event, container }: SubscriberArgs<ImportRequestedEvent>): Promise<void> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  runImports(container, event.data.seller_id).catch((error: unknown) =>
    logger.error("Stock import could not run", error instanceof Error ? error : undefined)
  )
}

export const config: SubscriberConfig = {
  event: IMPORT_REQUESTED_EVENT,
  context: { subscriberId: "inventory-import-requested" },
}
