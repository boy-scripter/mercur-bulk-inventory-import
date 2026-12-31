import { MedusaService } from "@medusajs/framework/utils"
import { resumeAfterStart } from "../../lib/resume-after-start"
import { InventoryImport } from "./models/inventory-import"
import { InventoryImportBatch } from "./models/inventory-import-batch"

class InventoryImportModuleService extends MedusaService({ InventoryImport, InventoryImportBatch }) {
  /** Medusa calls this once, after subscribers and routes are loaded. */
  readonly __hooks = { onApplicationStart: resumeAfterStart }
}

export default InventoryImportModuleService
