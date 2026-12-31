const assert = require("node:assert/strict")
const fs = require("node:fs")

const HEADER = "sku,location_id,quantity"

module.exports = async function runChecks({ base, password, db, seed, eventFile, stop, start }) {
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
    const started = await call(user, "POST", root, { ...body, import_id: checked.body.import_id })
    if (started.status !== 202) return started
    return await finished(user, started.body.import.id)
  }
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
  const find = async (user, id) => (await call(user, "GET", `${root}?limit=100`)).body.imports.find((row) => row.id === id)
  /** Waits for the worker, and answers with the result and the skipped rows. */
  const finished = async (user, id, seconds = 60) => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(100)) {
      const record = await find(user, id)
      if (["completed", "failed"].includes(record.status)) {
        const { body } = await call(user, "GET", `${root}/${id}/skipped`)
        return { status: 200, body: { import: record, skipped: body.skipped } }
      }
    }
    throw Error(`The import did not finish: ${JSON.stringify(await find(user, id))}`)
  }
  const begin = async (user, body) => {
    const checked = await preview(user, body)
    const { status, body: started } = await call(user, "POST", root, { ...body, import_id: checked.body.import_id })
    assert.equal(status, 202, JSON.stringify(started))
    return started.import
  }
  /** Copies BULK-0 many times in SQL. Creating thousands of offers through workflows would take too long. */
  const cloneOffers = async (count) => {
    const { rows: [{ owners }] } = await db.query(
      `select table_name owners from information_schema.columns
       where table_schema = 'public' and column_name in ('inventory_item_id', 'seller_id') group by table_name having count(*) = 2`
    )
    await db.query(`
      with source as (
        select o as offer, i as item, x as link, s as owner, l as level
        from offer o
        join offer_inventory_item x on x.offer_id = o.id
        join inventory_item i on i.id = x.inventory_item_id
        join "${owners}" s on s.inventory_item_id = i.id
        join inventory_level l on l.inventory_item_id = i.id
        where o.sku = 'BULK-0' and o.seller_id = '${a.seller}'
        limit 1
      ), n as (select generate_series(1, ${count}) n),
      items as (insert into inventory_item select r.* from source, n, jsonb_populate_record(null::inventory_item, to_jsonb(item) || jsonb_build_object('id', 'iitem_big' || n, 'sku', 'big-' || n)) r),
      offers as (insert into offer select r.* from source, n, jsonb_populate_record(null::offer, to_jsonb(offer) || jsonb_build_object('id', 'offer_big' || n, 'sku', 'BIG-' || n)) r),
      owners as (insert into "${owners}" select r.* from source, n, jsonb_populate_record(null::"${owners}", to_jsonb(owner) || jsonb_build_object('id', 'own_big' || n, 'inventory_item_id', 'iitem_big' || n)) r),
      links as (insert into offer_inventory_item select r.* from source, n, jsonb_populate_record(null::offer_inventory_item, to_jsonb(link) || jsonb_build_object('id', 'link_big' || n, 'inventory_item_id', 'iitem_big' || n, 'offer_id', 'offer_big' || n)) r)
      insert into inventory_level select r.* from source, n, jsonb_populate_record(null::inventory_level, to_jsonb(level) || jsonb_build_object('id', 'ilev_big' || n, 'inventory_item_id', 'iitem_big' || n)) r`)
  }
  const bigLevels = async () => {
    const { rows } = await db.query("select inventory_item_id || '|' || location_id as key, stocked_quantity::int stocked from inventory_level where inventory_item_id like 'iitem_big%'")
    return new Map(rows.map(({ key, stocked }) => [key, stocked]))
  }
  const BIG = 5000
  const bigRows = (quantity) => Array.from({ length: BIG }, (_, n) => [`BIG-${n + 1},${delhi},${quantity}`, `BIG-${n + 1},${pune},${quantity}`]).flat()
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
      assert.deepEqual(statuses, [202, 409, 409, 409, 409])
      await finished(a, checked.import_id)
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
    "a batch that cannot be saved is undone and reported": async () => {
      const before = await level(a, "BULK-2")
      await db.query("alter table inventory_level add constraint test_block check (stocked_quantity <> 666) not valid")
      try {
        const { body } = await apply(a, request([`BULK-2,${delhi},50`, `BULK-2,${pune},5`, `NEW-FAIL,${delhi},2`, `BULK-3,${delhi},666`]))
        assert.deepEqual([body.import.status, body.import.saved, body.import.skipped], ["failed", 0, 4])
        assert.ok(body.skipped.every(({ reason }) => /Import this row again/.test(reason)))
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
    "imports of one vendor run in the order they were sent": async () => {
      const first = await begin(a, request([`BULK-10,${delhi},5`]))
      const second = await begin(a, request([`BULK-10,${delhi},3`], "add"))
      await Promise.all([finished(a, first.id), finished(a, second.id)])
      assert.equal((await level(a, "BULK-10")).stocked, 8)
    },
    "a repeated row is found across batches": async () => {
      await cloneOffers(BIG)
      const rows = [...bigRows(1).slice(0, 250), `BIG-1,${delhi},1`]
      const { body } = await apply(a, request(rows, "add"))
      assert.deepEqual([body.import.saved, body.import.skipped], [250, 1])
      assert.match(body.skipped[0].reason, /Repeats/)
      assert.equal((await bigLevels()).get(`iitem_big1|${delhi}`), 11)
    },
    "a bad batch does not stop the others": async () => {
      await db.query("alter table inventory_level add constraint test_block check (stocked_quantity <> 666) not valid")
      try {
        const rows = bigRows(20).slice(0, 300)
        rows[150] = rows[150].replace(/20$/, "666")
        const { body } = await apply(a, request(rows))
        assert.deepEqual([body.import.status, body.import.saved, body.import.skipped, body.import.total], ["completed", 200, 100, 300])
        assert.deepEqual([body.skipped[0].line, body.skipped.at(-1).line], [102, 201])
      } finally {
        await db.query("alter table inventory_level drop constraint test_block")
      }
    },
    "a stopped import can be continued by hand, by its vendor only": async () => {
      // As left behind by a server that died while saving: one row saved, one not, one changed by a sale since then.
      const { id } = await begin(a, request([`BULK-11,${delhi},5`, `BULK-12,${delhi},5`, `BULK-13,${delhi},5`], "add"))
      await finished(a, id)
      const skus = ["BULK-11", "BULK-12", "BULK-13"]
      const levels = await Promise.all(skus.map((sku) => level(a, sku)))
      const rows = skus.map((sku, index) => ({ line: index + 2, sku, location_id: delhi, quantity: 5 }))
      const targets = rows.map(({ line, sku, location_id }, index) => ({ line, sku, location_id, lock_key: levels[index].item, before: 10, after: 15 }))
      await db.query("update inventory_level set stocked_quantity = 10, raw_stocked_quantity = '{\"value\":\"10\"}' where id = $1", [levels[1].id])
      await db.query("update inventory_level set stocked_quantity = 14, raw_stocked_quantity = '{\"value\":\"14\"}' where id = $1", [levels[2].id])
      await db.query("update inventory_import_batch set status = 'saving', saved = 0, rows = $2, targets = $3 where import_id = $1 and position = 1", [id, JSON.stringify(rows), JSON.stringify(targets)])
      await db.query("update inventory_import set status = 'processing', saved = 0, updated_at = now() - interval '1 minute' where id = $1", [id])

      assert.equal((await find(a, id)).is_stalled, true)
      assert.equal((await call(b, "POST", `${root}/${id}/resume`)).status, 404)
      assert.equal((await call(b, "GET", `${root}/${id}/skipped`)).status, 404)
      assert.equal((await call(viewer, "POST", `${root}/${id}/resume`)).status, 403)
      await db.query("update inventory_import set claimed_until = now() + interval '1 minute' where id = $1", [id])
      assert.equal((await call(a, "POST", `${root}/${id}/resume`)).status, 409, "another worker is on it")
      assert.equal((await find(a, id)).is_stalled, false)
      await db.query("update inventory_import set claimed_until = null where id = $1", [id])

      const answers = await Promise.all([1, 2, 3].map(() => call(a, "POST", `${root}/${id}/resume`)))
      assert.ok(answers.some(({ status }) => status === 202))
      const { body } = await finished(a, id)
      assert.deepEqual([body.import.saved, body.import.skipped], [2, 1])
      assert.match(body.skipped[0].reason, /Please check the stock/)
      assert.deepEqual((await Promise.all(skus.map((sku) => level(a, sku)))).map(({ stocked }) => stocked), [15, 15, 14])
      assert.equal((await call(a, "POST", `${root}/${id}/resume`)).status, 409, "finished")
    },
    "10,000 rows are saved while orders keep coming": async () => {
      const file = request(bigRows(50))
      const began = Date.now()
      const checked = await preview(a, file)
      const checkedAt = Date.now()
      const started = await call(a, "POST", root, { ...file, import_id: checked.body.import_id })
      const startedAt = Date.now()
      assert.equal(started.status, 202, JSON.stringify(started.body))
      const waits = []
      for (let n = 0; n < 15; n += 1) {
        const at = Date.now()
        const { status, body } = await call(a, "POST", "/vendor/reservations", { location_id: delhi, inventory_item_id: `iitem_big${1 + n * 300}`, quantity: 1 })
        assert.equal(status, 200, JSON.stringify(body))
        waits.push(Date.now() - at)
      }
      const { body } = await finished(a, started.body.import.id, 900)
      console.log(`TIMES check ${checkedAt - began} ms, start ${startedAt - checkedAt} ms, all saved ${Date.now() - startedAt} ms, slowest order ${Math.max(...waits)} ms`)
      assert.deepEqual([body.import.saved + body.import.unchanged, body.import.skipped, body.import.total], [BIG * 2, 0, BIG * 2])
      const levels = await bigLevels()
      assert.equal(levels.size, BIG * 2)
      assert.ok([...levels.values()].every((stocked) => stocked === 50))
      const { rows: [{ reserved }] } = await db.query("select sum(reserved_quantity)::int reserved from inventory_level where inventory_item_id like 'iitem_big%'")
      assert.equal(reserved, 15, "no order may be lost")
    },
    "a server that dies in the middle continues after its restart and adds nothing twice": async () => {
      const rows = bigRows(7).slice(0, 3000)
      const { id } = await begin(a, request(rows, "add"))
      const deadline = Date.now() + 60_000
      while ((await find(a, id)).saved < 500) {
        assert.ok(Date.now() < deadline, "the import is too slow to be cut off")
        await sleep(20)
      }
      await stop()
      const { rows: [cut] } = await db.query("select status, saved from inventory_import where id = $1", [id])
      assert.ok(cut.status === "processing" && cut.saved < rows.length, JSON.stringify(cut))
      await start()
      const { body } = await finished(a, id, 120)
      console.log(`RESTART cut off at ${cut.saved}, then saved ${body.import.saved}, unclear ${body.import.skipped}`)
      assert.equal(body.import.saved + body.import.skipped, rows.length)
      const values = [...(await bigLevels()).values()]
      assert.equal(values.filter((stocked) => ![50, 57].includes(stocked)).length, 0, "nothing may be added twice")
      assert.ok(values.filter((stocked) => stocked === 57).length >= body.import.saved)
    },
  }

  let failures = 0
  for (const [name, check] of Object.entries(checks)) {
    const began = Date.now()
    try {
      await check()
      console.log(`PASS ${name} (${Date.now() - began} ms)`)
    } catch (error) {
      failures += 1
      console.log(`FAIL ${name}\n${error.stack}`)
    }
  }
  console.log(`${Object.keys(checks).length - failures} passed, ${failures} failed`)
  return failures
}
