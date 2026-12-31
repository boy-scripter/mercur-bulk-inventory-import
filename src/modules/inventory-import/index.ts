import { Module } from "@medusajs/framework/utils"
import { INVENTORY_IMPORT_MODULE } from "../../lib/constants"
import InventoryImportModuleService from "./service"

export default Module(INVENTORY_IMPORT_MODULE, { service: InventoryImportModuleService })
export { InventoryImportModuleService }
