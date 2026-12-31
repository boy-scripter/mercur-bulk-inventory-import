import type { RouteConfig } from "@mercurjs/dashboard-sdk"
import { ImportForm } from "../../components/import-form"
import { ImportHistory } from "../../components/import-history"

export const config: RouteConfig = {
  label: "Import stock",
  nested: "/inventory",
}

export const handle = {
  breadcrumb: () => "Import stock",
}

export default function InventoryImportPage() {
  return (
    <div className="flex flex-col gap-y-3" data-testid="inventory-import-page">
      <ImportForm />
      <ImportHistory />
    </div>
  )
}
