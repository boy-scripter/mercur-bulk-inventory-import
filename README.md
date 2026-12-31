# @xross-dev/mercur-inventory-import

Lets a vendor update the stock of many SKUs from one CSV file, in the vendor panel. There is no admin page.
It changes stock only: it never creates offers and never touches prices. When an offer has no stock item yet, the import creates one.

Needs Mercur `>=2.4.1` and Medusa `>=2.22.3 <2.24.0`.

## Install

```ts
// medusa-config.ts
export default defineConfig(withMercur({
  plugins: [{ resolve: "@xross-dev/mercur-inventory-import", options: {} }],
}))
```

Then run `npx medusa db:migrate` (adds one table, `inventory_import`) and rebuild the vendor panel.

With more than one server instance, use a shared locking module (Redis or Postgres). The default lock is per process.

## How a vendor uses it

1. Open **Inventory > Import stock** and choose the **stock location**. A vendor with one location has it chosen already.
   **Several locations** uses the `location_id` column of the file instead.
2. Download the template. It lists the vendor's own SKUs at the chosen location, or at all of them.
3. Fill in the `quantity` column. Rows left empty are ignored.
4. Upload the file and choose what the quantity means: **Set as new total** or **Add to current stock**.
5. **Check file** shows current and new stock and every row with an error. Nothing is saved yet.
6. **Import** saves the valid rows. The rows with errors can be downloaded, corrected and uploaded again.

## The file

Only `sku`, `location_id` and `quantity` are read. Their order does not matter and other columns are ignored.

- `sku` is the SKU of the vendor's **offer**.
- `location_id` may be empty when a location was chosen, or when the vendor has only one. A row that names **another** location than the chosen one is skipped, never moved.
- `quantity` is a whole number, 0 or more.
- Up to 1,000 filled rows and 2 million characters per file. Files must be comma-separated.

**Excel** drops leading zeros (`00123` becomes `123`) and rewrites long numbers when it opens a CSV directly.
Vendors with SKUs like that should import the `sku` column as text.

## Rows that are skipped

| Reason | Detail |
|---|---|
| SKU not found | Also shown for a SKU that belongs to another vendor |
| Location not found | Also shown for another vendor's location |
| Row is for another location | The row names a different location than the one chosen |
| No permission to edit offers | The offer has no stock item yet, and creating one changes the offer |
| Kit, pack or foreign stock item | One SKU must be exactly one unit of one stock item that is linked to the vendor's store. Mercur's `createOffersWorkflow` links all stock items to the vendor of the **first** offer, so scripts must create offers one vendor at a time |
| Below reserved units | Stock cannot be lowered under what open orders hold |
| Repeated row | The same stock item and location appears earlier in the file |

## Offers without a stock item

The import creates the stock item, links it to the offer and the vendor, and sets its quantity, all in one step.
The preview marks these rows **New stock item**. The item is named after the product and variant, and its SKU is
`<offer SKU>-<store handle>`, because Mercur needs stock item SKUs to be unique across the marketplace.

An offer with stock tracking turned off is imported, but marked **Stock not tracked**: its quantity does not limit sales.

## How stock stays correct

- The import re-reads stock while holding the locks Medusa uses for reservations, so parallel orders and imports are not lost.
- All valid rows are saved together. If saving fails, they are all undone and the import is marked **Failed**.
- Each check can be imported once, so a double click cannot add stock twice.
- Importing the same file again in Add mode asks for confirmation first.
- An import that stays **Not finished** means the server stopped in the middle. Check those SKUs before uploading again.
- Changes go through Medusa's own workflow, so `inventory-level.created` and `inventory-level.updated` are sent as usual.

## API

All routes act for the signed-in vendor only.

| Route | Permission | Purpose |
|---|---|---|
| `GET /vendor/inventory-import/template?location_id=` | `inventory_items: view` | The CSV template |
| `GET /vendor/inventory-import/locations` | `inventory_items: view` | The vendor's stock locations |
| `GET /vendor/inventory-import` | `inventory_items: view` | Import history |
| `POST /vendor/inventory-import/preview` | `inventory_items: edit` | Check a file |
| `POST /vendor/inventory-import` | `inventory_items: edit` | Import a checked file |

Mercur enforces these permissions only when a permissions module is installed. Without one, every member of a store has full access.

## Development

```bash
bun install
bun run test
bun run typecheck
bun run build
# Runs the built plugin in a throwaway app and database, then removes both:
TEST_DATABASE_URL=postgres://user:pass@127.0.0.1:5432/postgres bun run test:native
```
