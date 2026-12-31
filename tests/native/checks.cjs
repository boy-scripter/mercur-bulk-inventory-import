const assert = require("node:assert/strict")
const fs = require("node:fs")

const HEADER = "sku,location_id,quantity"

module.exports = async function runChecks({ base, password, db, seed, eventFile }) {
  const call = async (user, method, path, body, sellerId = user?.seller) => {
    const response = await fetch(base + path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(user?.token ? { authorization: `Bearer ${user.token}` } : {}),
        ...(sellerId ? { "x-seller-id": sellerId } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    return { status: response.status, body: await response.json().catch(() => ({})) }
  }
  const login = async (key) => {
    const { body, status } = await call(null, "POST", "/auth/member/emailpass", { email: seed[key].email, password })
    assert.equal(status, 200, JSON.stringify(body))
    return { ...seed[key], token: body.token }
  }
  const [a, b, viewer] = [await login("a"), await login("b"), await login("viewer")]
  const limited = await login("limited")
  const [delhi, pune] = a.locations

  const root = "/vendor/inventory-import"
  const request = (rows, mode = "set", location_id = null) => ({ file_name: "t.csv", mode, location_id, content: [HEADER, ...rows].join("\n") })
  const preview = (user, body) => call(user, "POST", `${root}/preview`, body)
  const apply = async (user, body) => {
    const checked = await preview(user, body)
    assert.equal(checked.status, 200, JSON.stringify(checked.body))
    return await call(user, "POST", root, { ...body, import_id: checked.body.import_id })
  }
  const level = async (user, sku, location = user.locations[0]) => {
    const { rows: [row] } = await db.query(
      `select l.id, l.stocked_quantity::int stocked, l.reserved_quantity::int reserved, x.inventory_item_id item
       from offer o join offer_inventory_item x on x.offer_id = o.id and x.deleted_at is null
       left join inventory_level l on l.inventory_item_id = x.inventory_item_id and l.location_id = $3 and l.deleted_at is null
       where o.seller_id = $1 and o.sku = $2`,
      [user.seller, sku, location]
    )
    return row
  }

  const checks = {
    "no sign-in is refused": async () => {
      assert.equal((await call(null, "GET", root)).status, 401)
      assert.equal((await call(null, "POST", root, request([`ONE,${delhi},1`]))).status, 401)
    },
    "template lists own SKUs at every location with an empty quantity": async () => {
      const { body } = await call(a, "GET", `${root}/template`)
      const lines = body.csv.split("\r\n")
      // 40 plain offers (4 without a stock item) and one untracked, at two locations. The kit and the pack are left out.
      assert.equal(lines.length - 1, 41 * 2)
      assert.ok(lines.some((line) => line === `"ONE","${delhi}",,"Product, ONE - Red","Delhi",10,0`), lines[1])
      assert.ok(lines.some((line) => line.startsWith(`"'-DASH"`)))
      assert.ok(!body.csv.includes("ONLY-B") && !body.csv.includes("KIT") && !body.csv.includes("PACK"))
      // Unfilled, it changes nothing.
      const unfilled = await preview(a, { ...request([], "add"), content: body.csv })
      assert.equal(unfilled.status, 400)
      const filled = body.csv.replace(`"'-DASH","${delhi}",,`, `"'-DASH","${delhi}",7,`)
      const { body: checked } = await preview(a, { ...request([], "add"), content: filled })
      assert.deepEqual(checked.changes.map(({ sku, next }) => [sku, next]), [["-DASH", 17]])
    },
    "preview writes nothing": async () => {
      const { body } = await preview(a, request([`TWO,${delhi},99`]))
      assert.equal(body.changes[0].next, 99)
      assert.equal((await level(a, "TWO")).stocked, 10)
    },
    "valid rows are saved, bad rows skipped, events sent": async () => {
      const rows = [`ONE,${delhi},25`, `ONE,${pune},4`, `TWO,${delhi},10`, `NOPE,${delhi},1`, `KIT,${delhi},1`, `PACK,${delhi},1`, `TWO,${pune},x`]
      const { status, body } = await apply(a, request(rows))
      assert.equal(status, 200, JSON.stringify(body))
      const { saved, unchanged, skipped } = body.import
      assert.deepEqual({ saved, unchanged, skipped, status: body.import.status }, { saved: 2, unchanged: 1, skipped: 4, status: "completed" })
      assert.deepEqual(body.skipped.map(({ line }) => line), [5, 6, 7, 8])
      const [updated, created] = [await level(a, "ONE"), await level(a, "ONE", pune)]
      assert.deepEqual([updated.stocked, created.stocked], [25, 4])
      const readEvents = () => (fs.existsSync(eventFile) ? fs.readFileSync(eventFile, "utf8") : "")
      for (let wait = 0; wait < 30 && readEvents().split("\n").length < 3; wait += 1) await new Promise((done) => setTimeout(done, 100))
      const events = readEvents()
      assert.ok(events.includes(`inventory-level.updated ${updated.id}`), events)
      assert.ok(events.includes(`inventory-level.created ${created.id}`), events)
      assert.ok(!events.includes((await level(a, "TWO")).id), "an unchanged row must not announce a change")
    },
    "another vendor's SKU, location and store are out of reach": async () => {
      const { body } = await apply(a, request([`ONLY-B,${b.locations[0]},1`, `ONLY-B,${delhi},1`, `TWO,${b.locations[0]},1`]))
      assert.deepEqual([body.import.saved, body.import.skipped], [0, 3])
      assert.equal(body.skipped[0].reason, "SKU was not found in your offers")
      assert.equal((await level(b, "ONLY-B")).stocked, 10)
      // The same SKU sold by both changes only the uploader's stock.
      await apply(a, request([`SHARED,${delhi},77`]))
      assert.deepEqual([(await level(a, "SHARED")).stocked, (await level(b, "SHARED")).stocked], [77, 10])
      assert.ok((await call(a, "POST", `${root}/preview`, request(["ONLY-B,,1"]), b.seller)).status >= 400)
    },
    "a stock item owned by someone else cannot be set through an own offer": async () => {
      const foreign = await level(b, "ONLY-B")
      const own = await level(a, "BULK-29")
      const relink = (from, to) =>
        db.query("update offer_inventory_item set inventory_item_id = $2 where inventory_item_id = $1 and offer_id in (select id from offer where seller_id = $3)", [from, to, a.seller])
      await relink(own.item, foreign.item)
      try {
        const { body } = await apply(a, request([`BULK-29,${delhi},1`]))
        assert.deepEqual([body.import.saved, body.import.skipped], [0, 1])
      } finally {
        await relink(foreign.item, own.item)
      }
    },
    "locations and template follow the vendor and the chosen location": async () => {
      const { body } = await call(a, "GET", `${root}/locations`)
      assert.deepEqual(body.locations, [{ id: delhi, name: "Delhi" }, { id: pune, name: "Pune" }])
      const { body: one } = await call(a, "GET", `${root}/template?location_id=${pune}`)
      assert.equal(one.csv.split("\r\n").length - 1, 41)
      assert.ok(!one.csv.includes(delhi))
      const { body: foreign } = await call(a, "GET", `${root}/template?location_id=${b.locations[0]}`)
      assert.equal(foreign.csv.split("\r\n").length, 1)
    },
    "the chosen location fills empty cells, refuses other rows and must be the vendor's own": async () => {
      const { body } = await apply(a, request(["BULK-5,,33", `BULK-6,${delhi},44`], "set", pune))
      assert.deepEqual([body.import.saved, body.import.skipped, body.import.location_name], [1, 1, "Pune"])
      assert.match(body.skipped[0].reason, /Row is for Delhi/)
      assert.deepEqual([(await level(a, "BULK-5", pune)).stocked, (await level(a, "BULK-5")).stocked, (await level(a, "BULK-6")).stocked], [33, 10, 10])
      assert.equal((await preview(a, request(["BULK-5,,1"], "set", b.locations[0]))).status, 400)
    },
    "a missing stock item is created, linked and owned by the vendor": async () => {
      const file = request([`NEW,${delhi},5`, `NEW,${pune},6`, `ONE,${delhi},26`])
      const { body: checked } = await preview(a, file)
      assert.deepEqual(checked.changes.map(({ creates_item }) => creates_item), [true, true, false])
      assert.equal(await level(a, "NEW"), undefined, "the preview must not create it")

      const { status, body } = await apply(a, file)
      assert.equal(status, 200, JSON.stringify(body))
      assert.equal(body.import.saved, 3)
      const [first, second] = [await level(a, "NEW"), await level(a, "NEW", pune)]
      assert.deepEqual([first.stocked, second.stocked, (await level(a, "ONE")).stocked], [5, 6, 26])
      assert.equal(first.item, second.item, "one stock item for both locations")

      // Mercur's own vendor API sees it for this vendor only.
      const own = await call(a, "GET", `/vendor/inventory-items/${first.item}`)
      assert.equal(own.status, 200)
      assert.match(own.body.inventory_item.sku, /^NEW-/)
      assert.equal(own.body.inventory_item.title, "Product, NEW - Red")
      assert.ok((await call(b, "GET", `/vendor/inventory-items/${first.item}`)).status >= 400)
      assert.equal(await level(b, "NEW"), undefined, "the other vendor's offer stays as it was")

      const readEvents = () => fs.readFileSync(eventFile, "utf8")
      for (let wait = 0; wait < 30 && !readEvents().includes(first.id); wait += 1) await new Promise((done) => setTimeout(done, 100))
      assert.ok(readEvents().includes(`inventory-level.created ${first.id}`))

      // The next import uses the same item.
      assert.equal((await apply(a, request([`NEW,${delhi},9`]))).body.import.saved, 1)
      assert.deepEqual([(await level(a, "NEW")).stocked, (await level(a, "NEW")).item], [9, first.item])
    },
    "parallel imports of a SKU without a stock item create one item": async () => {
      const results = await Promise.all([1, 2, 3, 4].map((quantity) => apply(a, request(["NEW-RACE,,".concat(quantity)], "add", delhi))))
      assert.deepEqual(results.map(({ status }) => status), [200, 200, 200, 200], JSON.stringify(results.map(({ body }) => body.message)))
      const { rows } = await db.query("select x.id from offer_inventory_item x join offer o on o.id = x.offer_id where o.sku = 'NEW-RACE' and x.deleted_at is null")
      assert.equal(rows.length, 1)
      assert.equal((await level(a, "NEW-RACE")).stocked, 10)
    },
    "creating a stock item needs the right to edit offers": async () => {
      const { body } = await apply(limited, request(["NEW,,5", "HAS-ITEM,,6"]))
      assert.deepEqual([body.import.saved, body.import.skipped], [1, 1])
      assert.match(body.skipped[0].reason, /permission to edit offers/)
    },
    "empty location works for a vendor with one location": async () => {
      const { body } = await apply(b, request(["ONLY-B,,12"]))
      assert.equal(body.import.saved, 1)
      assert.equal((await level(b, "ONLY-B")).stocked, 12)
    },
    "view-only member can read but not import": async () => {
      assert.equal((await call(viewer, "GET", root)).status, 200)
      assert.equal((await call(viewer, "GET", `${root}/template`)).status, 200)
      assert.equal((await preview(viewer, request(["X,,1"]))).status, 403)
      assert.equal((await call(viewer, "POST", root, request(["X,,1"]))).status, 403)
    },
    "one import id is applied once, even when sent five times at once": async () => {
      const body = request([`ADD,${delhi},5`], "add")
      const { body: checked } = await preview(a, body)
      const send = () => call(a, "POST", root, { ...body, import_id: checked.import_id })
      const statuses = (await Promise.all(Array.from({ length: 5 }, send))).map(({ status }) => status).sort()
      assert.deepEqual(statuses, [200, 409, 409, 409, 409])
      assert.equal((await send()).status, 409)
      assert.equal((await level(a, "ADD")).stocked, 15)
      assert.ok((await preview(a, body)).body.last_imported_at, "the repeat must be reported")
      assert.equal((await preview(a, { ...body, mode: "set" })).body.last_imported_at, null)
    },
    "parallel Add imports all count, next to new reservations": async () => {
      const { item, stocked } = await level(a, "RACE")
      const reserve = () =>
        call(a, "POST", "/vendor/reservations", { location_id: delhi, inventory_item_id: item, quantity: 1 })
      const add = (quantity) => apply(a, request([`RACE,${delhi},${quantity}`, `BULK-1,${delhi},${quantity}`], "add"))
      const results = await Promise.all([1, 2, 3, 4, 5].flatMap((quantity) => [add(quantity), reserve()]))
      assert.ok(results.every(({ status }) => status < 300), JSON.stringify(results.map(({ status, body }) => [status, body.message])))
      const after = await level(a, "RACE")
      assert.deepEqual([after.stocked, after.reserved], [stocked + 15, 5])
    },
    "stock cannot go below reserved units": async () => {
      const { body } = await apply(a, request([`RACE,${delhi},4`]))
      assert.match(body.skipped[0].reason, /5 units are reserved/)
      assert.equal((await apply(a, request([`RACE,${delhi},5`]))).body.import.saved, 1)
    },
    "untracked offers are flagged": async () => {
      assert.equal((await preview(a, request([`UNTRACKED,${delhi},1`]))).body.changes[0].is_tracked, false)
    },
    "bad input gets a readable 400": async () => {
      for (const content of ["", "nonsense", `${HEADER}\n`, `${HEADER}\n"A`]) {
        const { status, body } = await preview(a, { ...request([]), content })
        assert.equal(status, 400, content)
        assert.ok(body.message)
      }
      assert.equal((await preview(a, { ...request(["A,,1"]), mode: "replace" })).status, 400)
      assert.equal((await call(a, "POST", root, request([`ONE,${delhi},1`]))).status, 400)
    },
    "a large file fits the body limit": async () => {
      const padding = Array.from({ length: 15_000 }, (_, index) => `SKU-${index},${delhi},,${"p".repeat(60)}`)
      const content = [`${HEADER},product`, ...padding, `TWO,${delhi},11,last`].join("\n")
      const { status, body } = await preview(a, { ...request([]), content })
      assert.equal(status, 200, JSON.stringify(body))
      assert.equal(body.changes.length, 1)
    },
    "history shows only the vendor's own imports, newest first": async () => {
      const mine = (await call(a, "GET", `${root}?limit=100`)).body
      const theirs = (await call(b, "GET", root)).body
      assert.equal(theirs.count, 1)
      assert.ok(mine.count > 5 && mine.imports.every(({ status }) => status === "completed"))
      const dates = mine.imports.map(({ created_at }) => created_at)
      assert.deepEqual(dates, [...dates].sort().reverse())
      assert.ok(!mine.imports.some(({ id }) => id === theirs.imports[0].id))
    },
    "a failed write saves nothing and is recorded as failed": async () => {
      const before = await level(a, "BULK-2")
      await db.query("alter table inventory_level add constraint test_block check (stocked_quantity <> 666) not valid")
      try {
        const { status } = await apply(a, request([`BULK-2,${delhi},50`, `BULK-2,${pune},5`, `NEW-FAIL,${delhi},2`, `BULK-3,${delhi},666`]))
        assert.ok(status >= 400)
      } finally {
        await db.query("alter table inventory_level drop constraint test_block")
      }
      assert.equal((await level(a, "BULK-2")).stocked, before.stocked)
      // New stock items are undone too, and the SKU can be imported again.
      assert.equal(await level(a, "NEW-FAIL"), undefined)
      const { rows } = await db.query("select id from inventory_item where sku like 'NEW-FAIL-seller%' and deleted_at is null")
      assert.equal(rows.length, 0)
      assert.equal((await apply(a, request([`NEW-FAIL,${delhi},3`]))).body.import.saved, 1)
      assert.equal((await level(a, "BULK-2", pune)).id, null)
      assert.equal((await call(a, "GET", root)).body.imports[1].status, "failed")
      assert.equal((await apply(a, request([`BULK-3,${delhi},6`]))).body.import.saved, 1, "the locks must be free again")
    },
  }

  let failures = 0
  for (const [name, check] of Object.entries(checks)) {
    try {
      await check()
      console.log(`PASS ${name}`)
    } catch (error) {
      failures += 1
      console.log(`FAIL ${name}\n${error.stack}`)
    }
  }
  console.log(`${Object.keys(checks).length - failures} passed, ${failures} failed`)
  return failures
}
