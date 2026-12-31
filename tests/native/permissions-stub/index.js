// Mercur enforces permissions only when a "permissions" module exists. This one limits the members listed in TEST_RIGHTS_FILE.
const fs = require("node:fs")
const { Module } = require("@medusajs/framework/utils")

class PermissionsStub {
  async resolvePermissions(actor, catalog) {
    const file = process.env.TEST_RIGHTS_FILE
    const rights = (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {})[actor.actor_id] ?? {}
    return Object.fromEntries(catalog.map(({ key }) => [key, rights[key] ?? "manage"]))
  }
}

module.exports = Module("permissions", { service: PermissionsStub })
