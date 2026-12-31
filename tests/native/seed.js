const fs = require("node:fs")
const { ContainerRegistrationKeys: keys, Modules } = require("@medusajs/framework/utils")
const medusa = require("@medusajs/medusa/core-flows")
const mercur = require("@mercurjs/core/workflows")

const BULK_SKUS = 30

/** Vendor "a" has two locations, vendor "b" one, "viewer" may only read, and "limited" may not edit offers. */
exports.default = async function seed({ container: c }) {
  const db = c.resolve(keys.PG_CONNECTION)
  const { name } = (await db.raw("select current_database() as name")).rows[0]
  if (!/^invimp_[0-9a-f]{32}$/.test(name)) throw Error("Not a disposable database")

  const run = async (flow, input) => (await flow(c).run({ input })).result
  const [store] = await c.resolve(Modules.STORE).listStores()
  await run(medusa.updateStoresWorkflow, {
    selector: { id: store.id },
    update: { supported_currencies: [{ currency_code: "inr", is_default: true }] },
  })
  const profile =
    (await db("shipping_profile").first()) ??
    (await run(medusa.createShippingProfilesWorkflow, { data: [{ name: "Test", type: "default" }] }))[0]

  const out = {}
  for (const [key, locationNames] of [["a", ["Delhi", "Pune"]], ["b", ["Goa"]], ["viewer", ["Agra"]], ["limited", ["Kochi"]]]) {
    const email = `${key}@example.invalid`
    const auth = await c.resolve(Modules.AUTH).register("emailpass", { body: { email, password: process.env.TEST_PASSWORD } })
    const seller = await run(mercur.createSellerAccountWorkflow, {
      auth_identity_id: auth.authIdentity.id,
      member_email: email,
      first_name: key,
      last_name: "Test",
      seller: { name: `Seller ${key}`, email, currency_code: "inr" },
    })
    await run(mercur.approveSellerWorkflow, { seller_id: seller.id })
    const { data: [member] } = await c.resolve(keys.QUERY).graph({ entity: "member", fields: ["id"], filters: { email } })
    const locations = await run(mercur.createSellerStockLocationsWorkflow, {
      seller_id: seller.id,
      locations: locationNames.map((name) => ({ name, address: { city: name, country_code: "in", address_1: "Test" } })),
    })
    out[key] = { email, seller: seller.id, member: member.id, locations: locations.map(({ id }) => id) }
  }
  fs.writeFileSync(
    process.env.TEST_RIGHTS_FILE,
    JSON.stringify({ [out.viewer.member]: { inventory_items: "view", offers: "view" }, [out.limited.member]: { offers: "view" } })
  )

  const { a, b, limited } = out
  const plain = (sku) => ({ sku, items: [1] })
  const offers = [
    ...["ONE", "TWO", "RACE", "ADD", "-DASH", "SHARED"].map((sku) => ({ who: a, ...plain(sku) })),
    ...Array.from({ length: BULK_SKUS }, (_, index) => ({ who: a, ...plain(`BULK-${index}`) })),
    { who: a, sku: "KIT", items: [1, 1] },
    { who: a, sku: "PACK", items: [2] },
    { who: a, sku: "UNTRACKED", items: [1], manage_inventory: false },
    { who: b, ...plain("SHARED") },
    { who: b, ...plain("ONLY-B") },
    ...["NEW", "NEW-RACE", "NEW-FAIL", "NEW-UI"].map((sku) => ({ who: a, ...plain(sku) })),
    { who: b, ...plain("NEW") },
    { who: limited, ...plain("NEW") },
    { who: limited, ...plain("HAS-ITEM") },
  ]
  const skus = [...new Set(offers.map(({ sku }) => sku))]
  await run(mercur.createProductsWorkflow, {
    created_by: a.member,
    products: skus.map((sku) => ({
      title: `Product, ${sku}`,
      status: "published",
      attributes: [],
      variants: [{ title: "Red", sku, options: {} }],
    })),
  })
  const variants = new Map((await db("product_variant").whereIn("sku", skus)).map((row) => [row.sku, row.id]))
  // One vendor per call: Mercur links every stock item of a call to the vendor of its first offer.
  const createOffers = (vendorOffers) => run(mercur.createOffersWorkflow, {
    offers: vendorOffers.map(({ who, sku, items, manage_inventory = true }) => ({
      seller_id: who.seller,
      created_by: who.member,
      sku,
      variant_id: variants.get(sku),
      shipping_profile_id: profile.id,
      manage_inventory,
      allow_backorder: false,
      inventory_items: items.map((required_quantity, index) => ({
        sku: `${sku}-${who.email[0]}-${index}`,
        required_quantity,
        stock_levels: [{ location_id: who.locations[0], stocked_quantity: 10 }],
      })),
      prices: [{ amount: 100, currency_code: "inr" }],
    })),
  })
  for (const vendor of [a, b, limited]) await createOffers(offers.filter(({ who }) => who === vendor))
  // Offers like these come from older imports: they exist, but no stock item is linked.
  await db.raw("delete from offer_inventory_item where offer_id in (select id from offer where sku like 'NEW%')")
  fs.writeFileSync(process.env.TEST_SEED_FILE, JSON.stringify(out))
}
