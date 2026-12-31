// Copied into the test app as a subscriber: records which stock levels announced a change.
const fs = require("node:fs")

exports.default = async ({ event }) => fs.appendFileSync(process.env.TEST_EVENT_FILE, `${event.name} ${event.data.id}\n`)
exports.config = { event: ["inventory-level.created", "inventory-level.updated"] }
