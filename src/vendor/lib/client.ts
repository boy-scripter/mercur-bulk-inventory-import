import { createClient, vendorAuth } from "@mercurjs/client"
import type {
  ApplyImportRequest,
  ImportListResponse,
  ImportRequest,
  LocationsResponse,
  PreviewResponse,
  SkippedRowsResponse,
  StartImportResponse,
  TemplateResponse,
} from "../../lib/api-types"

// Provided by the host dashboard build.
declare const __BACKEND_URL__: string

interface InventoryImportVendorClient {
  readonly vendor: {
    readonly inventoryImport: {
      query(input: { readonly limit: number; readonly offset: number }): Promise<ImportListResponse>
      mutate(input: ApplyImportRequest): Promise<StartImportResponse>
      readonly preview: { mutate(input: ImportRequest): Promise<PreviewResponse> }
      readonly template: { query(input: { readonly location_id?: string }): Promise<TemplateResponse> }
      readonly locations: { query(): Promise<LocationsResponse> }
      readonly $id: {
        readonly resume: { mutate(input: { readonly $id: string }): Promise<StartImportResponse> }
        readonly skipped: { query(input: { readonly $id: string }): Promise<SkippedRowsResponse> }
      }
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
