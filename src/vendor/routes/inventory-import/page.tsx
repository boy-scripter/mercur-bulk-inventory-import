import type { RouteConfig } from "@mercurjs/dashboard-sdk"
import { SingleColumnPage } from "@mercurjs/dashboard-shared"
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
    <SingleColumnPage>
      <ImportForm />
      <ImportHistory />
    </SingleColumnPage>
  )
}
