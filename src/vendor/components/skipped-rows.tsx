import { Container, createDataTableColumnHelper } from "@medusajs/ui"
import { DataTable } from "@mercurjs/dashboard-shared"
import type { SkippedRowDto } from "../../lib/api-types"
import { TABLE_PREFIX } from "../lib/constants"
import { downloadErrorsFile } from "../lib/errors-file"
import { useTableOffset } from "../lib/use-table-page"

const PAGE_SIZE = 20

const columnHelper = createDataTableColumnHelper<SkippedRowDto>()
const columns = [
  columnHelper.accessor("line", { header: "Line" }),
  columnHelper.accessor("sku", { header: "SKU", cell: ({ getValue }) => getValue() || "-" }),
  columnHelper.accessor("quantity", { header: "Quantity" }),
  columnHelper.accessor("reason", { header: "Reason" }),
]

interface SkippedRowsProps {
  readonly rows: readonly SkippedRowDto[]
}

export const SkippedRows = ({ rows }: SkippedRowsProps) => {
  const offset = useTableOffset(TABLE_PREFIX.skipped)
  if (rows.length === 0) return null

  return (
    <Container className="divide-y p-0" data-testid="inventory-import-skipped">
      <DataTable
        data={rows.slice(offset, offset + PAGE_SIZE)}
        columns={columns}
        getRowId={(row) => String(row.line)}
        rowCount={rows.length}
        pageSize={PAGE_SIZE}
        prefix={TABLE_PREFIX.skipped}
        enableSearch={false}
        heading="Rows with errors"
        headingLevel="h2"
        subHeading="These rows are not imported. Correct them in the downloaded file and upload it again."
        action={{ label: "Download errors", onClick: () => downloadErrorsFile(rows) }}
      />
    </Container>
  )
}
