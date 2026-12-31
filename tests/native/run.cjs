/**
 * Runs the plugin inside a throwaway Mercur app and database.
 *   TEST_DATABASE_URL=postgres://user:pass@127.0.0.1:5432/postgres node tests/native/run.cjs [--serve]
 * Needs `bun run build` first. --serve keeps the app running after the checks for a manual look at the panel.
 */
const assert = require("node:assert/strict")
const { randomUUID } = require("node:crypto")
const { spawn, spawnSync } = require("node:child_process")
const fs = require("node:fs")
const net = require("node:net")
const path = require("node:path")
const { Client } = require("pg")

const START_TIMEOUT_SECONDS = 180
const root = path.resolve(__dirname, "../..")
const url = new URL(process.env.TEST_DATABASE_URL)
assert(["localhost", "127.0.0.1"].includes(url.hostname), "Use a local database server")

const name = `invimp_${randomUUID().replaceAll("-", "")}`
const app = path.join(root, ".native", name)
const plugin = path.join(app, "node_modules/@xross-dev/mercur-inventory-import")
const files = { TEST_SEED_FILE: "seed.json", TEST_RIGHTS_FILE: "rights.json", TEST_EVENT_FILE: "events.txt" }
const admin = new Client({ connectionString: url.href })
url.pathname = `/${name}`

const env = {
  NODE_ENV: "development",
  DATABASE_URL: url.href,
  MEDUSA_DISABLE_TELEMETRY: "true",
  TEST_PASSWORD: randomUUID(),
  TEST_FILES: __dirname,
  ...Object.fromEntries(Object.entries(files).map(([key, file]) => [key, path.join(app, file)])),
}
for (const key of ["PATH", "Path", "SystemRoot", "HOME", "USERPROFILE", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "COMSPEC", "TEST_ORIGIN"]) {
  if (process.env[key]) env[key] = process.env[key]
}
const cli = require.resolve("@medusajs/cli/cli.js")

function execute(...args) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: app, stdio: "inherit", env })
  assert.equal(result.status, 0, args.join(" "))
}

async function getFreePort() {
  const probe = net.createServer()
  await new Promise((done) => probe.listen(0, "127.0.0.1", done))
  const { port } = probe.address()
  await new Promise((done) => probe.close(done))
  return port
}

async function startServer(port) {
  const server = spawn(process.execPath, [cli, "start", "-p", String(port)], { cwd: app, stdio: "inherit", env })
  const base = `http://127.0.0.1:${port}`
  for (let second = 0; second < START_TIMEOUT_SECONDS; second += 1) {
    if (server.exitCode !== null) break
    if (await fetch(`${base}/health`).then((response) => response.ok, () => false)) return { server, base }
    await new Promise((done) => setTimeout(done, 1000))
  }
  server.kill()
  throw Error("The test app did not start")
}

function createApp() {
  fs.mkdirSync(plugin, { recursive: true })
  fs.mkdirSync(path.join(app, "src/subscribers"), { recursive: true })
  fs.copyFileSync(path.join(root, "package.json"), path.join(plugin, "package.json"))
  fs.cpSync(path.join(root, ".medusa/server"), path.join(plugin, ".medusa/server"), { recursive: true })
  fs.copyFileSync(path.join(__dirname, "medusa-config.cjs"), path.join(app, "medusa-config.js"))
  fs.copyFileSync(path.join(__dirname, "event-log.js"), path.join(app, "src/subscribers/event-log.js"))
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "native-test", private: true, dependencies: { "@medusajs/medusa": "2.22.3" } }))
}

async function main() {
  await admin.connect()
  createApp()
  await admin.query(`CREATE DATABASE ${name}`)
  const db = new Client({ connectionString: url.href })
  try {
    execute("db:migrate", "--skip-search", "--skip-scripts")
    execute("exec", path.join(__dirname, "seed.js"))
    // Seeding sends events too. Only those of the checks matter.
    fs.rmSync(env.TEST_EVENT_FILE, { force: true })
    await db.connect()
    const port = Number(process.env.TEST_PORT) || (await getFreePort())
    let { server, base } = await startServer(port)
    const stop = async () => {
      const closed = new Promise((done) => server.once("exit", done))
      if (server.exitCode === null && server.signalCode === null) {
        server.kill("SIGKILL")
        await closed
      }
    }
    const start = async () => {
      server = (await startServer(port)).server
    }
    try {
      const seed = JSON.parse(fs.readFileSync(env.TEST_SEED_FILE, "utf8"))
      const failures = await require("./checks.cjs")({ base, password: env.TEST_PASSWORD, db, seed, eventFile: env.TEST_EVENT_FILE, stop, start })
      if (failures > 0) process.exitCode = 1
      if (process.argv.includes("--serve")) {
        console.log(`READY ${base} a@example.invalid ${env.TEST_PASSWORD}`)
        await new Promise((done) => server.once("exit", done))
      }
    } finally {
      await stop()
    }
  } finally {
    await db.end().catch(() => undefined)
    await admin.query(`DROP DATABASE ${name} WITH (FORCE)`)
  }
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await admin.end()
    fs.rmSync(app, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  })
