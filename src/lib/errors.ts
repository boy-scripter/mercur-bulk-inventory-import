import { MedusaError } from "@medusajs/framework/utils"

export const invalidInput = (message: string): MedusaError => new MedusaError(MedusaError.Types.INVALID_DATA, message)

export const conflict = (message: string): MedusaError => new MedusaError(MedusaError.Types.CONFLICT, message)
