import { Button, Container, Text } from "@medusajs/ui"
import { Link } from "react-router-dom"

export const config = { zone: "inventory.list.before" }

export default function ImportStockButton() {
  return (
    <Container className="flex items-center justify-between px-6 py-4">
      <Text size="small" className="text-ui-fg-subtle">Update the stock of many SKUs from one CSV file.</Text>
      <Button size="small" variant="secondary" asChild>
        <Link to="/inventory-import">Import stock</Link>
      </Button>
    </Container>
  )
}
