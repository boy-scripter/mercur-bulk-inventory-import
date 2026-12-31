import { Button, Table, Text } from "@medusajs/ui"
import type { SkippedRowDto } from "../../lib/api-types"
import { toCsv } from "../../lib/csv"
import { downloadCsv } from "../lib/browser"

const VISIBLE_ROWS = 50
// The first three columns match the template, so a corrected file can be uploaded as it is.
const HEADER = ["sku", "location_id", "quantity", "reason", "line"]

interface SkippedRowsProps {
  readonly rows: readonly SkippedRowDto[]
}

export const SkippedRows = ({ rows }: SkippedRowsProps) => {
  if (rows.length === 0) return null

  const download = (): void =>
    downloadCsv(
      "skipped-rows.csv",
      toCsv(HEADER, rows.map((row) => [row.sku, row.location_id, row.quantity, row.reason, row.line]))
    )

  return (
    <div data-testid="inventory-import-skipped">
      <div className="flex items-center justify-between px-6 py-4">
        <Text size="small" weight="plus" className="text-ui-fg-error">{`Rows with errors (${rows.length})`}</Text>
        <Button size="small" variant="secondary" onClick={download}>Download errors</Button>
      </div>
      <div className="overflow-x-auto">
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Line</Table.HeaderCell>
              <Table.HeaderCell>SKU</Table.HeaderCell>
              <Table.HeaderCell>Quantity</Table.HeaderCell>
              <Table.HeaderCell>Reason</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {rows.slice(0, VISIBLE_ROWS).map((row) => (
              <Table.Row key={row.line}>
                <Table.Cell>{row.line}</Table.Cell>
                <Table.Cell>{row.sku || "-"}</Table.Cell>
                <Table.Cell>{row.quantity}</Table.Cell>
                <Table.Cell>{row.reason}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      </div>
      {rows.length > VISIBLE_ROWS ? (
        <Text size="small" className="text-ui-fg-subtle px-6 py-4">
          {`Showing the first ${VISIBLE_ROWS}. Download the file to see all of them.`}
        </Text>
      ) : null}
    </div>
  )
}
