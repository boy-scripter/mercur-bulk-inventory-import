export const INVENTORY_IMPORT_MODULE = "inventoryImport"
export const IMPORT_ID_PREFIX = "invimp"
/** Tells the worker that a vendor has an import to run. */
export const IMPORT_REQUESTED_EVENT = "inventory-import.requested"

export const MAX_FILLED_ROWS = 10_000
/** Rows saved together. Small enough that orders never wait long for the locks. */
export const BATCH_SIZE = 100
/** A worker that stops renewing its claim for this long counts as stopped. */
export const CLAIM_SECONDS = 30
/** Characters of CSV text. A template lists every SKU at every location, so it can be long even when few rows are filled. */
export const MAX_FILE_CHARS = 2_000_000
/** Request body limit. Leaves room for JSON escaping and multi-byte characters. */
export const MAX_BODY_SIZE = "8mb"
export const MAX_QUANTITY = 999_999_999
