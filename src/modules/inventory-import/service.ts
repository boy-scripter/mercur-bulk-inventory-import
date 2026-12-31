import { MedusaService } from "@medusajs/framework/utils"
import { InventoryImport } from "./models/inventory-import"

class InventoryImportModuleService extends MedusaService({ InventoryImport }) {}

export default InventoryImportModuleService
