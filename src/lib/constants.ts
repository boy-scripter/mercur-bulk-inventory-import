export const INVENTORY_IMPORT_MODULE = "inventoryImport"
export const IMPORT_ID_PREFIX = "invimp"

export const MAX_FILLED_ROWS = 1000
/** Characters of CSV text. A template lists every SKU at every location, so it can be long even when few rows are filled. */
export const MAX_FILE_CHARS = 2_000_000
/** Request body limit. Leaves room for JSON escaping and multi-byte characters. */
export const MAX_BODY_SIZE = "8mb"
export const MAX_QUANTITY = 999_999_999
