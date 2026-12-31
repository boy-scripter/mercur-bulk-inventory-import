import { Badge, Container, createDataTableColumnHelper } from "@medusajs/ui"
import { DataTable } from "@mercurjs/dashboard-shared"
import type { ImportChangeDto } from "../../lib/api-types"
import { TABLE_PREFIX } from "../lib/constants"
import { useTableOffset } from "../lib/use-table-page"

const PAGE_SIZE = 20

const ACTION_BADGES = {
  create: { label: "New at location", color: "blue" },
  update: { label: "Update", color: "green" },
  unchanged: { label: "No change", color: "grey" },
} as const

const ResultBadges = ({ change }: { readonly change: ImportChangeDto }) => {
  const badge = ACTION_BADGES[change.action]
  return (
    <div className="flex gap-x-2">
      <Badge size="2xsmall" color={badge.color}>{badge.label}</Badge>
      {change.creates_item ? <Badge size="2xsmall" color="purple">New stock item</Badge> : null}
      {change.is_tracked ? null : <Badge size="2xsmall" color="orange">Stock not tracked</Badge>}
    </div>
  )
}

const columnHelper = createDataTableColumnHelper<ImportChangeDto>()
const columns = [
  columnHelper.accessor("sku", { header: "SKU" }),
  columnHelper.accessor("location_name", { header: "Location" }),
  columnHelper.accessor("current", {
    header: "Current stock",
    headerAlign: "right",
    cell: ({ getValue }) => <div className="text-right">{getValue() ?? "-"}</div>,
  }),
  columnHelper.accessor("next", {
    header: "New stock",
    headerAlign: "right",
    cell: ({ getValue }) => <div className="text-right">{getValue()}</div>,
  }),
  columnHelper.display({ id: "result", header: "Result", cell: ({ row }) => <ResultBadges change={row.original} /> }),
]

interface ChangesTableProps {
  readonly changes: readonly ImportChangeDto[]
  readonly skippedCount: number
  readonly isImporting: boolean
  readonly onImport: () => void
}

export const ChangesTable = ({ changes, skippedCount, isImporting, onImport }: ChangesTableProps) => {
  const offset = useTableOffset(TABLE_PREFIX.changes)
  const saveCount = changes.filter((change) => change.action !== "unchanged").length

  return (
    <Container className="divide-y p-0" data-testid="inventory-import-changes">
      <DataTable
        data={changes.slice(offset, offset + PAGE_SIZE)}
        columns={columns}
        getRowId={(change) => String(change.line)}
        rowCount={changes.length}
        pageSize={PAGE_SIZE}
        prefix={TABLE_PREFIX.changes}
        enableSearch={false}
        heading="Check the changes"
        headingLevel="h2"
        subHeading={`${saveCount} to save, ${changes.length - saveCount} without change, ${skippedCount} with errors`}
        action={{
          label: isImporting ? "Importing..." : `Import ${saveCount} rows`,
          disabled: saveCount === 0 || isImporting,
          onClick: onImport,
        }}
        emptyState={{ empty: { heading: "Nothing to import", description: "No row in this file can be saved." } }}
      />
    </Container>
  )
}
