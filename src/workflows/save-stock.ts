import type { CreateInventoryItemInput } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import { WorkflowResponse, createWorkflow, transform, when } from "@medusajs/framework/workflows-sdk"
import { batchInventoryItemLevelsWorkflow, createRemoteLinkStep, emitEventStep } from "@medusajs/medusa/core-flows"
import { OfferWorkflowEvents, createSellerInventoryItemsWorkflow } from "@mercurjs/core/workflows"
import { MercurModules } from "@mercurjs/types"

export interface NewStockItem {
  readonly offer_id: string
  /** Includes its quantities, as `location_levels`. */
  readonly item: CreateInventoryItemInput
}

interface StockLevelInput {
  readonly inventory_item_id: string
  readonly location_id: string
  readonly stocked_quantity: number
}

export interface SaveStockInput {
  readonly seller_id: string
  readonly new_items: readonly NewStockItem[]
  readonly create: readonly StockLevelInput[]
  readonly update: readonly StockLevelInput[]
}

/** Saves the stock of one import, including stock items that offers do not have yet. All of it is undone if one step fails. */
export const saveStockWorkflow = createWorkflow("inventory-import-save-stock", function (input: SaveStockInput) {
  when({ input }, (data) => data.input.new_items.length > 0).then(() => {
    const items = createSellerInventoryItemsWorkflow.runAsStep({
      input: transform({ input }, (data) => ({
        seller_id: data.input.seller_id,
        inventory_items: data.input.new_items.map(({ item }) => item),
      })),
    })
    // Items come back in the order they were sent, which Mercur's own offer workflow relies on too.
    const links = transform({ input, items }, (data) =>
      data.items.map((item, index) => ({
        [MercurModules.OFFER]: { offer_id: data.input.new_items[index]?.offer_id },
        [Modules.INVENTORY]: { inventory_item_id: item.id },
        data: { required_quantity: 1 },
      }))
    )
    createRemoteLinkStep(links)
    emitEventStep({
      eventName: OfferWorkflowEvents.UPDATED,
      data: transform({ input }, (data) => data.input.new_items.map(({ offer_id }) => ({ id: offer_id }))),
    })
  })
  const levels = batchInventoryItemLevelsWorkflow.runAsStep({
    input: transform({ input }, (data) => ({ create: [...data.input.create], update: [...data.input.update], delete: [] })),
  })
  return new WorkflowResponse(levels)
})
