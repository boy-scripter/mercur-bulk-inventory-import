import { createClient, vendorAuth } from "@mercurjs/client"
import type {
  ApplyImportRequest,
  ApplyImportResponse,
  ImportListResponse,
  ImportRequest,
  LocationsResponse,
  PreviewResponse,
  TemplateResponse,
} from "../../lib/api-types"

// Provided by the host dashboard build.
declare const __BACKEND_URL__: string

interface InventoryImportVendorClient {
  readonly vendor: {
    readonly inventoryImport: {
      query(input: { readonly limit: number; readonly offset: number }): Promise<ImportListResponse>
      mutate(input: ApplyImportRequest): Promise<ApplyImportResponse>
      readonly preview: { mutate(input: ImportRequest): Promise<PreviewResponse> }
      readonly template: { query(input: { readonly location_id?: string }): Promise<TemplateResponse> }
      readonly locations: { query(): Promise<LocationsResponse> }
    }
  }
}

const client: InventoryImportVendorClient = createClient({
  baseUrl: typeof __BACKEND_URL__ === "undefined" ? "" : __BACKEND_URL__,
  auth: vendorAuth(),
})

export const inventoryImport = client.vendor.inventoryImport

export const LOCATIONS_KEY = ["inventory-import", "locations"]
export const HISTORY_KEY = ["inventory-import", "history"]
