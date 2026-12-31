import { container } from "@medusajs/framework"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { listUnfinishedSellers } from "./import-store"
import { requestRun } from "./request-run"

/** Added to the time a claim still holds, so the claim is surely over when the worker looks. */
const CLAIM_MARGIN_SECONDS = 1

/** `medusa exec` and `medusa db:*` start the app too, but end as soon as their own work is done. */
const isShortCommand = (): boolean => process.argv.some((arg) => arg === "exec" || arg.startsWith("db:"))

/** Continues imports that were cut off by a restart. One query, and nothing else when all are finished. */
export async function resumeAfterStart(): Promise<void> {
  if (isShortCommand()) return
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  try {
    const sellers = await listUnfinishedSellers(container)
    if (sellers.length === 0) return
    logger.info(`Stock import: continuing unfinished imports of ${sellers.length} vendor(s)`)
    for (const { seller_id, wait_seconds } of sellers) {
      // The old worker's claim may still hold. The event then waits for it once.
      await requestRun(container, seller_id, wait_seconds > 0 ? wait_seconds + CLAIM_MARGIN_SECONDS : 0)
    }
  } catch (error) {
    // The server must start anyway. The vendor can still continue the import from the page.
    logger.error("Stock import: unfinished imports could not be continued", error instanceof Error ? error : undefined)
  }
}
