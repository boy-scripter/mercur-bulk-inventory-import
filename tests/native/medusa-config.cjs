const path = require("node:path")
const { withMercur } = require("@mercurjs/core")

const url = new URL(process.env.DATABASE_URL)
const isDisposable = ["127.0.0.1", "localhost"].includes(url.hostname) && /^\/invimp_[0-9a-f]{32}$/.test(url.pathname)
if (!isDisposable) throw Error("A disposable local test database is required")

const origin = process.env.TEST_ORIGIN ?? "http://localhost"
module.exports = withMercur({
  admin: { disable: true },
  projectConfig: {
    databaseUrl: url.href,
    databaseDriverOptions: { connection: { ssl: false } },
    http: { storeCors: origin, adminCors: origin, vendorCors: origin, authCors: origin, jwtSecret: "test", cookieSecret: "test" },
  },
  plugins: [{ resolve: "@xross-dev/mercur-inventory-import", options: {} }],
  modules: [
    { resolve: path.join(process.env.TEST_FILES, "permissions-stub"), key: "permissions" },
    { resolve: "@mercurjs/core/modules/admin-ui", options: { disable: true } },
    { resolve: "@mercurjs/core/modules/vendor-ui", options: { disable: true } },
  ],
})
// Not installed in this workspace.
module.exports.plugins = module.exports.plugins.filter((plugin) => plugin.resolve !== "@medusajs/draft-order")
