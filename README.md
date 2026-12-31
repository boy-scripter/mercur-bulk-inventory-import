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

Then run `npx medusa db:migrate` (adds the tables `inventory_import` and `inventory_import_batch`) and rebuild the vendor panel.

### Upgrading from 0.1

Run `npx medusa db:migrate` and rebuild the vendor panel. An import that 0.1 left unfinished is marked **Failed**.
`POST /vendor/inventory-import` now answers `202` as soon as the import is queued, instead of waiting for its result.

### More than one server

One server needs nothing else. With several servers, or a separate worker, register a shared event bus and a shared
locking module. The default ones work inside a single process only.

```ts
// medusa-config.ts, modules
{ resolve: "@medusajs/medusa/event-bus-redis", options: { redisUrl: process.env.REDIS_URL } },
{
  resolve: "@medusajs/medusa/locking",
  options: {
    providers: [
      { resolve: "@medusajs/medusa/locking-redis", id: "locking-redis", is_default: true, options: { redisUrl: process.env.REDIS_URL } },
    ],
  },
},
```

## How a vendor uses it

1. Open **Inventory > Import stock** and choose the **stock location**. A vendor with one location has it chosen already.
   **Several locations** uses the `location_id` column of the file instead.
2. Download the template. It lists the vendor's own SKUs at the chosen location, or at all of them.
3. Fill in the `quantity` column. Rows left empty are ignored.
4. Upload the file and choose what the quantity means: **Set as new total** or **Add to current stock**.
5. **Check file** shows current and new stock and every row with an error. Nothing is saved yet.
6. **Import** puts the file in the queue and answers at once. The vendor can leave the page.
7. **Past imports** shows the progress and the result. **Download errors** gives the rows that were not saved, to correct and upload again.

## The file

Only `sku`, `location_id` and `quantity` are read. Their order does not matter and other columns are ignored.

- `sku` is the SKU of the vendor's **offer**.
- `location_id` may be empty when a location was chosen, or when the vendor has only one. A row that names **another** location than the chosen one is skipped, never moved.
- `quantity` is a whole number, 0 or more.
- Up to 10,000 filled rows and 2 million characters per file. Files must be comma-separated.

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

## How an import runs

1. The request stores the import and its rows, in batches of 100, and sends `inventory-import.requested`.
2. A subscriber starts a worker. It saves one batch after another, updates the progress, and stops when nothing is left.
3. A vendor's imports run one after another, in the order they were sent. Different vendors do not wait for each other.

There is no scheduled job. An import that was cut off is continued:

- when the server starts again: one query looks for unfinished imports,
- when the vendor opens the import page,
- with the **Continue import** button, shown while an import is **Stopped**.

A worker holds a claim of 30 seconds that it keeps renewing, so an import never has two workers. After a crash, the
next start waits until the old claim is over.

## How stock stays correct

- Each batch re-reads stock while holding the locks Medusa uses for reservations, so parallel orders and imports are not lost.
- A batch is saved completely or not at all. It is tried 3 times. If it still fails, its rows are reported and the other batches go on.
- Finished batches stay saved. **Failed** means that errors kept every row from being saved.
- Stock before and after is noted before a batch is saved. A continued import compares it with the real stock, so nothing is added twice.
  If stock is neither number, because it was also changed by something else, the row is reported as **Please check the stock**.
- If the server dies in the very moment a new stock item is created, an unused stock item can stay behind. The offer gets a new one.
- Each check can be imported once, so a double click cannot add stock twice.
- Importing the same file again in Add mode asks for confirmation first.
- Changes go through Medusa's own workflow, so `inventory-level.created` and `inventory-level.updated` are sent as usual.

## API

All routes act for the signed-in vendor only.

| Route | Permission | Purpose |
|---|---|---|
| `GET /vendor/inventory-import/template?location_id=` | `inventory_items: view` | The CSV template |
| `GET /vendor/inventory-import/locations` | `inventory_items: view` | The vendor's stock locations |
| `GET /vendor/inventory-import` | `inventory_items: view` | Import history and progress |
| `POST /vendor/inventory-import/preview` | `inventory_items: edit` | Check a file |
| `POST /vendor/inventory-import` | `inventory_items: edit` | Queue a checked file |
| `GET /vendor/inventory-import/:id/skipped` | `inventory_items: view` | Rows that were not saved |
| `POST /vendor/inventory-import/:id/resume` | `inventory_items: edit` | Continue a stopped import |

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
