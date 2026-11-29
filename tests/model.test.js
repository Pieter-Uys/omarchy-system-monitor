// Run from the repository with: node --test tests/*.test.js
const test = require("node:test")
const assert = require("node:assert")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")

const root = path.join(__dirname, "..")
const M = {}
vm.runInNewContext(fs.readFileSync(path.join(root, "Model.js"), "utf8"), M)
// Objects made inside the model's context have its own prototypes, so compare them as plain data.
const plain = v => JSON.parse(JSON.stringify(v))

const SAMPLE = [
  "cpu\t900\t1000",
  "mem\t32000000\t8000000",
  "swap\t1000\t250",
  "load\t1.92\t0.73\t0.56",
  "uptime\t93784",
  "cores\t16",
  "cputemp\t50000",
  "gputemp\t44000"
].join("\n")

test("parses a full sample and computes CPU from the delta", () => {
  const r = M.reading(M.parseSample(SAMPLE), { idle: 800, total: 800 })
  assert.ok(Math.abs(r.cpu - 0.5) < 1e-9) // 100 idle of 200 total
  assert.strictEqual(r.memFraction, 0.75)
  assert.strictEqual(r.swapFraction, 0.75)
  assert.deepStrictEqual(Array.from(r.load), [1.92, 0.73, 0.56])
  assert.strictEqual(r.cores, 16)
  assert.strictEqual(r.cpuTemp, 50)
  assert.strictEqual(r.gpuTemp, 44)
  assert.deepStrictEqual({ ...M.uptimeParts(r.uptimeSec) }, { days: 1, hours: 2, minutes: 3 })
})

test("first sample has no CPU figure yet", () => {
  const r = M.reading(M.parseSample(SAMPLE), null)
  assert.ok(isNaN(r.cpu))
  assert.deepStrictEqual({ ...r.cpuCounters }, { idle: 900, total: 1000 })
})

test("rejects malformed and out-of-range values", () => {
  const r = M.reading(M.parseSample("cpu\tabc\t1\nmem\t10\t20\ncputemp\t999999\ncores\t0\nload\t1e9"), null)
  assert.strictEqual(r.cpuCounters, null)
  assert.ok(isNaN(r.memFraction)) // available > total
  assert.ok(isNaN(r.cpuTemp))
  assert.strictEqual(r.cores, 1)
  assert.strictEqual(r.load.length, 0)
})

test("no swap reads as zero total", () => {
  const r = M.reading(M.parseSample("swap\t0\t0"), null)
  assert.strictEqual(r.swapTotalKb, 0)
})

// Guards: a runaway sample is cut off at 64 lines, and nothing before that is lost.
test("bounds the number of lines parsed", () => {
  const lines = Array(63).fill("filler\t0").concat("last\t1", "toolate\t1")
  assert.deepStrictEqual(Object.keys(M.parseSample(lines.join("\n"))), ["filler", "last"])
})

test("markup-shaped process names stay inert strings and are bounded", () => {
  const evil = '<img src="https://example.invalid/tracker">'
  const procs = M.parseProcs(`proc\t42\t12.5\t1024\t0\t0\t${evil}\nproc\t43\t1\t1\t0\t0\t${"x".repeat(500)}`, 16)
  assert.strictEqual(procs.length, 2)
  // Kept verbatim (never interpreted) — the QML sink is Text.PlainText.
  assert.strictEqual(procs[0].name, evil)
  assert.ok(procs[1].name.length <= 48)
})

test("strips control characters and rejects bad rows", () => {
  const procs = M.parseProcs([
    "proc\t1\t5\t1\t0\t0\tbad\u001b[31mname",
    "proc\tnotapid\t5\t1\t0\t0\tx",
    "proc\t2\tNaN\t1\t0\t0\tx",
    "other\t3\t1\t1\tx",
    "proc\t5\t1\t1.5\t0\t0\tfractional-memory",
    "proc\t6\t1\t-1\t0\t0\tnegative-memory",
    "proc\t4\t99999\t500\t0\t0\tclamped"
  ].join("\n"))
  assert.deepStrictEqual(Array.from(procs, p => p.name), ["bad[31mname", "clamped"])
  assert.strictEqual(procs[1].cpu, 100)
  assert.strictEqual(procs[1].memKb, 500)
})

test("caps the process list it reads", () => {
  const raw = Array.from({ length: 4100 }, (_, i) => `proc\t${i + 1}\t1\t1\t0\t0\tp${i}`).join("\n")
  assert.strictEqual(M.parseProcs(raw).length, 4000)
})

// Guards: a runaway process list is cut off at 4001 lines, and nothing before that is lost.
test("bounds the number of process lines parsed", () => {
  const lines = Array(4000).fill("rejected").concat("proc\t1\t1\t1\t0\t0\tlast", "proc\t2\t1\t1\t0\t0\ttoolate")
  assert.deepStrictEqual(Array.from(M.parseProcs(lines.join("\n")), p => p.name), ["last"])
})

const proc = (pid, name, cpu, memKb, killable = true) => ({ pid, start: String(pid * 10), name, cpu, memKb, killable })

test("processes sharing a name add up to one row per program", () => {
  const rows = M.groupProcs([
    proc(1, "chromium", 2, 1000), proc(2, "chromium", 1.5, 3000), proc(3, "kitty", 0.5, 500), proc(4, "chromium", 0, 200)
  ], "memory")
  assert.deepStrictEqual(Array.from(rows, r => [r.name, r.count, r.cpu, r.memKb]), [["chromium", 3, 3.5, 4200], ["kitty", 1, 0.5, 500]])
  assert.deepStrictEqual(plain(rows[0].members), [{ pid: 1, start: "10" }, { pid: 2, start: "20" }, { pid: 4, start: "40" }])
})

test("program names that match built-in object properties group like any other", () => {
  const names = ["constructor", "__proto__", "toString", "hasOwnProperty"]
  const procs = names.flatMap((n, i) => [proc(i * 2 + 1, n, 1, 100), proc(i * 2 + 2, n, 1, 100)])
  const rows = M.groupProcs(procs, "memory")
  assert.deepStrictEqual(Array.from(rows, r => [r.name, r.count]).sort(), names.map(n => [n, 2]).sort())
  assert.strictEqual(({}).count, undefined, "nothing was written onto Object.prototype")
  const stopping = [{ name: "__proto__", members: [{ pid: 3, start: "30" }], count: 2, cpu: 0, memKb: 0, forced: false, since: 1 }]
  const merged = M.mergeStopping(rows, stopping)
  assert.deepStrictEqual(Array.from(merged, r => [r.name, r.stopping]).filter(r => r[1]), [["__proto__", true]])
  assert.strictEqual(merged.length, 4)
  assert.strictEqual(merged.find(r => r.name === "constructor").stopping, false)
})

test("a program can be stopped only if every one of its processes can", () => {
  const rows = M.groupProcs([proc(1, "app", 1, 1), proc(2, "app", 1, 1, false), proc(3, "solo", 1, 1)], "memory")
  assert.deepStrictEqual(Array.from(rows, r => [r.name, r.killable]), [["app", false], ["solo", true]])
})

test("programs sort by memory or CPU, busiest first, cut to the top rows", () => {
  const procs = [proc(1, "a", 9, 100), proc(2, "b", 1, 900), proc(3, "c", 5, 500)]
  assert.deepStrictEqual(Array.from(M.groupProcs(procs, "memory"), r => r.name), ["b", "c", "a"])
  assert.deepStrictEqual(Array.from(M.groupProcs(procs, "cpu"), r => r.name), ["a", "c", "b"])
  assert.deepStrictEqual(Array.from(M.groupProcs(procs, "junk"), r => r.name), ["b", "c", "a"])
  assert.deepStrictEqual(Array.from(M.groupProcs(procs, "memory", 2), r => r.name), ["b", "c"])
  const many = Array.from({ length: 30 }, (_, i) => proc(i + 1, `p${i}`, 1, i))
  assert.strictEqual(M.groupProcs(many, "memory").length, 12)
})

test("a program's CPU share never reads above 100%", () => {
  assert.strictEqual(M.groupProcs([proc(1, "x", 70, 1), proc(2, "x", 60, 1)], "cpu")[0].cpu, 100)
})

test("label cycling and interval clamping", () => {
  assert.strictEqual(M.nextLabel("CPU"), "Memory")
  assert.strictEqual(M.nextLabel("Icon only"), "CPU + Memory")
  assert.strictEqual(M.nextLabel("CPU + Memory"), "CPU")
  assert.strictEqual(M.normalizeLabel("<b>x</b>"), "CPU + Memory")
  assert.strictEqual(M.worstLevel("normal", "hot"), "hot")
  assert.strictEqual(M.worstLevel("warm", "normal"), "warm")
  assert.strictEqual(M.intervalMs(0), 1000)
  assert.strictEqual(M.intervalMs(999), 60000)
  assert.strictEqual(M.intervalMs("junk"), 3000)
})

// Guards: a reading is tinted warm from 75%, not before, and hot higher up.
test("readings turn warm at 75%, and hot when higher", () => {
  assert.strictEqual(M.level(0.74), "normal")
  assert.strictEqual(M.level(0.75), "warm")
  assert.strictEqual(M.level(0.95), "hot")
  assert.strictEqual(M.tempLevel(90), "hot")
})

// Panel.qml plus its components.
function allQml() {
  const dir = path.join(root, "components")
  const parts = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith(".qml")).map(f => path.join(dir, f)) : []
  return [path.join(root, "Panel.qml"), ...parts].map(f => fs.readFileSync(f, "utf8")).join("\n")
}

test("every Text in the plugin's QML is plain text", () => {
  const qml = allQml()
  const texts = qml.match(/\bText\s*\{/g) || []
  // The only raw Text is the PlainText component, which pins the format.
  assert.strictEqual(texts.length, 1)
  assert.match(qml, /(?:component PlainText: |^)Text \{\s*textFormat: Text\.PlainText/m)
  assert.doesNotMatch(qml, /Text\.(RichText|StyledText|AutoText|MarkdownText)/)
})

// Guards: no text in the panel, including stop and kill messages, asks for a missing translation.
test("every translation key used in the plugin's QML and Format.js exists in en.json", () => {
  const qml = allQml()
  const en = JSON.parse(fs.readFileSync(path.join(root, "i18n", "en.json"), "utf8"))
  const format = fs.readFileSync(path.join(root, "Format.js"), "utf8")
  // Every quoted key in a QML call, as in t(force ? "a" : "b"). showNotice passes its key on to t.
  const calls = [...qml.matchAll(/(?:strings\.tn?|showNotice)\(([^()]*)\)/g)].map(m => m[1])
  const keys = calls.flatMap(args => [...args.matchAll(/"([^"]+)"/g)])
    .concat([...format.matchAll(/fx\.t\("([^"]+)"/g)]).map(m => m[1])
  assert.ok(keys.length > 0)
  for (const k of keys) assert.ok(k in en, `missing i18n key: ${k}`)
})

test("reads which processes can be stopped", () => {
  const procs = M.parseProcs([
    "proc\t10\t1\t1\t1\t555\tmine",
    "proc\t11\t1\t1\t0\t0\tsystem",
    "proc\t12\t1\t1\t1\t0\tno-start",
    "proc\t13\t1\t1\t2\t555\tbad-flag",
    "proc\t14\t1\t1\t1\tabc\tbad-start"
  ].join("\n"))
  assert.deepStrictEqual(Array.from(procs, p => [p.name, p.killable]), [["mine", true], ["system", false], ["no-start", false]])
  assert.strictEqual(procs[0].start, "555")
})

test("an unexpected kill result counts as refused", () => {
  for (const r of ["sent", "gone", "refused"]) assert.strictEqual(M.parseKillResult(r + "\n"), r)
  assert.strictEqual(M.parseKillResult("changed"), "refused")
  assert.strictEqual(M.parseKillResult("<b>stopped</b>"), "refused")
  assert.strictEqual(M.parseKillResult(""), "refused")
})

test("a failed check is never read as every process having exited", () => {
  assert.deepStrictEqual(Object.keys(M.parseAlive("alive\t12\nalive\t34\nok\n")), ["12", "34"])
  assert.deepStrictEqual(Object.keys(M.parseAlive("ok\n")), [])
  for (const raw of ["", "alive\t12\n", "alive\tabc\nok", "<b>ok</b>"]) assert.strictEqual(M.parseAlive(raw), null)
})

test("programs being stopped stay pinned at the top with live readings", () => {
  const groups = M.groupProcs([proc(1, "busy", 9, 100), proc(2, "steam", 3, 200), proc(5, "steam", 1, 50)], "cpu")
  const stopping = [
    { name: "steam", members: [{ pid: 2, start: "20" }], count: 2, cpu: 8, memKb: 8, forced: false, since: 5 },
    { name: "idle", members: [{ pid: 3, start: "30" }], count: 1, cpu: 0.5, memKb: 4, forced: true, since: 6 }
  ]
  const rows = M.mergeStopping(groups, stopping)
  assert.deepStrictEqual(Array.from(rows, r => [r.name, r.stopping, r.forced, r.cpu, r.count]), [
    ["steam", true, false, 4, 2], ["idle", true, true, 0.5, 1], ["busy", false, false, 9, 1]
  ])
  // A stopping row keeps the processes it's following, so a force kill targets only those.
  assert.deepStrictEqual(plain(rows[0].members), [{ pid: 2, start: "20" }])
  assert.strictEqual(rows[0].killable, false)
  assert.strictEqual(rows[2].killable, true)
})

test("meters keep their order and have translated labels", () => {
  assert.deepStrictEqual(Array.from(M.METERS), ["cpu", "gpu", "memory", "swap", "network"])
  const en = JSON.parse(fs.readFileSync(path.join(root, "i18n", "en.json"), "utf8"))
  for (const key of M.METERS) assert.ok(key in en, `missing i18n key: ${key}`)
})

test("each meter's visibility, fill, temperature and level", () => {
  const stats = { cpu: 0.5, memFraction: 0.95, swapTotalKb: 1000, swapFraction: 0.5, cpuTemp: 72, gpuTemp: 90, gpuLoad: 0.3 }
  const read = key => { const m = M.meter(key, stats); return [m.visible, m.fraction, m.temp, m.level] }
  // CPU and GPU tint for whichever of load and temperature runs hotter.
  assert.deepStrictEqual(read("cpu"), [true, 0.5, 72, "warm"])
  assert.deepStrictEqual(read("gpu"), [true, 0.3, 90, "hot"])
  assert.deepStrictEqual(read("memory"), [true, 0.95, NaN, "hot"])
  assert.deepStrictEqual(read("swap"), [true, 0.5, NaN, "normal"])
})

test("a GPU without a load reading shows its temperature in the bar instead", () => {
  const m = M.meter("gpu", { gpuTemp: 66, gpuLoad: NaN })
  assert.deepStrictEqual([m.visible, m.fraction, m.level], [true, 0.66, "normal"])
  assert.ok(isNaN(m.temp), "the temperature isn't repeated in the label")
  assert.strictEqual(M.meter("gpu", { gpuTemp: NaN, gpuLoad: NaN }).visible, false)
  const loadOnly = M.meter("gpu", { gpuTemp: NaN, gpuLoad: 0.4 })
  assert.deepStrictEqual([loadOnly.visible, loadOnly.fraction], [true, 0.4])
  assert.ok(isNaN(loadOnly.temp))
})

test("GPU load is read as a whole percentage and anything else is dropped", () => {
  assert.strictEqual(M.reading(M.parseSample("gpuload\t37"), null).gpuLoad, 0.37)
  for (const bad of ["101", "-1", "3.5", "<b>9</b>", ""]) {
    assert.ok(isNaN(M.reading(M.parseSample(`gpuload\t${bad}`), null).gpuLoad), bad)
  }
})

test("meters handle no swap and missing readings", () => {
  const noSwap = M.meter("swap", { swapTotalKb: 0, swapFraction: NaN })
  assert.deepStrictEqual([noSwap.visible, noSwap.fraction, noSwap.level], [true, 0, "normal"])
  assert.strictEqual(M.meter("swap", { swapTotalKb: NaN, swapFraction: NaN }).visible, false)
  const cpu = M.meter("cpu", { cpu: NaN, cpuTemp: NaN })
  assert.deepStrictEqual([cpu.visible, cpu.level], [true, "normal"])
  assert.ok(isNaN(cpu.temp))
  assert.strictEqual(M.meter("unknown", {}).visible, false)
})

test("a sleeping GPU shows as asleep, never as a temperature", () => {
  const asleep = M.reading(M.parseSample("gpusleep\t1"), null)
  assert.strictEqual(asleep.gpuAsleep, true)
  assert.ok(isNaN(asleep.gpuTemp))
  const m = M.meter("gpu", asleep)
  assert.deepStrictEqual([m.visible, m.fraction, m.level], [true, 0, "normal"])
  assert.ok(isNaN(m.temp))
  // A real reading wins, and anything but "1" isn't a sleep report.
  assert.strictEqual(M.reading(M.parseSample("gputemp\t61000\ngpusleep\t1"), null).gpuAsleep, false)
  assert.strictEqual(M.reading(M.parseSample("gpuload\t5\ngpusleep\t1"), null).gpuAsleep, false)
  assert.strictEqual(M.reading(M.parseSample("gpusleep\tyes"), null).gpuAsleep, false)
  assert.strictEqual(M.reading({}, null).gpuAsleep, false)
})

test("a check can report no more processes than it was asked about", () => {
  assert.deepStrictEqual(Object.keys(M.parseAlive("alive\t12\nalive\t34\nok\n", 2)), ["12", "34"])
  assert.strictEqual(M.parseAlive("alive\t12\nalive\t34\nok\n", 1), null)
  const many = Array.from({ length: 60 }, (_, i) => `alive\t${i + 1}`).concat("ok").join("\n")
  assert.strictEqual(Object.keys(M.parseAlive(many, 60)).length, 60)
  assert.strictEqual(M.parseAlive(many, 59), null)
  const tooMany = Array.from({ length: 4001 }, (_, i) => `alive\t${i + 1}`).concat("ok").join("\n")
  assert.strictEqual(M.parseAlive(tooMany), null)
})

test("code the shell runs avoids JavaScript its engine lacks", () => {
  // The shell's engine (Qt 6.12) has no Array.prototype.at, though Node, which runs these
  // tests, does, so a stray .at() would pass here and fail in the shell.
  const code = ["Model.js", "Format.js"].map(f => fs.readFileSync(path.join(root, f), "utf8")).join("\n") + "\n" + allQml()
  const withoutComments = code.replace(/\/\/.*$/gm, "")
  assert.doesNotMatch(withoutComments, /\.at\(/)
})

// Reads net lines in order, as the panel does, and gives the last [download, upload] rates.
function netRatesOf(...lines) {
  let prev = null, r
  for (const line of lines) {
    r = M.reading(M.parseSample(line), null, prev)
    prev = r.netCounters || prev
  }
  return [r.netDown, r.netUp]
}

// Guards criteria 1 and 4: rates add up over interfaces, per second, and are zero without any.
test("network rates total every interface, per second", () => {
  assert.deepStrictEqual(netRatesOf("net\t100\teth0:0:0 wlan0:50:10", "net\t300\teth0:2000:400 wlan0:1050:210"), [1500, 300])
  assert.deepStrictEqual(netRatesOf("net\t100\t", "net\t200\t"), [0, 0])
  const many = n => Array.from({ length: 65 }, (_, i) => `if${i}:${n}:${n}`).join(" ")
  assert.deepStrictEqual(netRatesOf(`net\t100\t${many(0)}`, `net\t200\t${many(10)}`), [640, 640], "only the first 64 are read")
})

// Guards criterion 2: there is no rate until two good samples can be compared.
test("the first network sample, or a bad one, has no rate", () => {
  assert.deepStrictEqual(netRatesOf("net\t100\teth0:5000:5000"), [NaN, NaN])
  for (const line of ["net\tjunk\teth0:9:9", "net\t-5\teth0:9:9", "net\t100\teth0:9:9", "cores\t4"]) {
    assert.deepStrictEqual(netRatesOf("net\t100\teth0:0:0", line), [NaN, NaN], line)
  }
  // A bad sample is skipped over, so the next good one still has something to compare with.
  assert.deepStrictEqual(netRatesOf("net\t100\teth0:0:0", "net\tjunk\teth0:9:9", "net\t300\teth0:2000:400"), [1000, 200])
})

// Guards criterion 3: a reset or reconnect is never negative or a spike, and hides no other traffic.
test("a network counter that drops, appears or is malformed adds nothing", () => {
  const first = "net\t100\teth0:9000000:9000000 wlan0:0:0"
  for (const [why, ...next] of [
    ["both drop", "net\t200\teth0:10:10 wlan0:100:100"],
    ["only received drops", "net\t200\teth0:10:9999999 wlan0:100:100"],
    ["only sent drops", "net\t200\teth0:9999999:10 wlan0:100:100"],
    ["malformed", "net\t200\teth0:1e9:9999999 wlan0:100:100"],
    ["back with its old counter", "net\t200\twlan0:0:0", "net\t300\teth0:9000000:9000000 wlan0:100:100"]
  ]) assert.deepStrictEqual(netRatesOf(first, ...next), [100, 100], why)
})

// The graph's heights after samples of [seconds it took, bytes per second down, up], read as the
// panel does. A null sample is one the helper got wrong.
function graphOf(...samples) {
  let prev = null, history = [], time = 0, rx = 0, tx = 0
  for (const sample of [[0, 0, 0], ...samples]) {
    if (sample) [time, rx, tx] = [time + sample[0] * 100, rx + sample[0] * sample[1], tx + sample[0] * sample[2]]
    const r = M.reading(M.parseSample(`uptime\t${time / 100}\n` + (sample ? `net\t${time}\teth0:${rx}:${tx}` : "net\tjunk\t")), null, prev)
    history = M.addHistory(history, r)
    prev = r.netCounters || prev
  }
  return Array.from(M.graph(history, "network"))
}
const ends = (...newest) => [...Array(20 - newest.length).fill(NaN), ...newest]

// Guards: the graph is empty before there is a rate, and a bad sample leaves it as it was.
test("the network graph starts empty, and a sample without a rate adds nothing", () => {
  assert.deepStrictEqual(graphOf(), ends())
  assert.deepStrictEqual(graphOf([3, 250000, 0], null), ends(1))
  assert.deepStrictEqual(graphOf([3, 250000, 0], [0, 0, 0]), ends(1), "nor does one in the same column")
})

// Guards: heights show download and upload together, against the peak or the floor.
test("the network graph scales to its highest rate, but never below the floor", () => {
  assert.deepStrictEqual(graphOf([3, 300000, 100000], [3, 600000, 200000]), ends(0.5, 1))
  assert.deepStrictEqual(graphOf([3, 25000, 0], [3, 0, 50000]), ends(0.1, 0.2))
})

// Guards: the graph covers the last minute, and an older peak stops setting the scale.
test("the network graph forgets what is over a minute old", () => {
  const quiet = n => Array(n).fill([3, 125000, 0])
  assert.deepStrictEqual(graphOf([3, 1000000, 0], ...quiet(19)), [1, ...Array(19).fill(0.125)])
  assert.deepStrictEqual(graphOf([3, 1000000, 0], ...quiet(20)), Array(20).fill(0.5))
  const next = { ...M.reading({}, null), uptimeSec: 63 }
  assert.strictEqual(M.addHistory([{ from: 0, to: 3, values: {} }], next).length, 1, "old samples are dropped")
})

// Guards: any refresh interval draws the same minute.
test("a network sample fills the columns it covers, and short ones share a column", () => {
  assert.deepStrictEqual(graphOf([9, 250000, 0]), ends(1, 1, 1))
  assert.deepStrictEqual(graphOf([500, 250000, 0]), Array(20).fill(1))
  assert.deepStrictEqual(graphOf([1, 50000, 0], [1, 250000, 0], [1, 0, 0], [3, 50000, 0]), ends(1, 0.2))
  assert.deepStrictEqual(graphOf([2, 0, 0], [3, 250000, 0], [3, 0, 0]), ends(0, 1, 0))
})

// A meter's newest points after reading samples in order, three seconds apart.
function pointsOf(key, count, ...samples) {
  let history = []
  samples.forEach((sample, i) => {
    const r = M.reading(M.parseSample(`${sample}\nuptime\t${(i + 1) * 3}`), { idle: 800, total: 800 })
    history = M.addHistory(history, r)
  })
  return Array.from(M.graph(history, key)).slice(-count)
}

// Guards: each graph plots what its meter fills to, GPU temperature and sleep included.
test("each graph plots what its meter fills to", () => {
  const gpu = line => pointsOf("gpu", 1, SAMPLE + "\n" + line)
  assert.deepStrictEqual(["cpu", "memory", "swap"].flatMap(key => pointsOf(key, 1, SAMPLE)), [0.5, 0.75, 0.75])
  assert.deepStrictEqual([gpu("gpuload\t37"), gpu(""), pointsOf("gpu", 1, "gpusleep\t1")], [[0.37], [0.44], [0]])
  assert.deepStrictEqual(pointsOf("swap", 1, "swap\t0\t0"), [0])
})

// Guards: a reading a sample doesn't have is unknown, not zero, and hides no other meter.
test("a missing reading leaves a gap in its own graph only", () => {
  const samples = [SAMPLE, "mem\t100\t50", SAMPLE]
  assert.deepStrictEqual(pointsOf("gpu", 4, ...samples), [NaN, 0.44, NaN, 0.44])
  assert.deepStrictEqual(pointsOf("memory", 4, ...samples), [NaN, 0.75, 0.5, 0.75])
})

// Guards: a reading beyond the meter's range stays inside the track.
test("graph points stay between 0 and 1", () => {
  assert.deepStrictEqual(pointsOf("gpu", 2, "gputemp\t120000", "gputemp\t-10000"), [1, 0])
})

// Guards: a malformed network line costs only the network graph its point.
test("a malformed network line leaves the other graphs alone", () => {
  const r = M.reading(M.parseSample("cpu\t900\t1000\nuptime\t3\nnet\tjunk\teth0:9:9"), { idle: 800, total: 800 })
  const newest = key => Array.from(M.graph(M.addHistory([], r), key)).pop()
  assert.deepStrictEqual([newest("cpu"), newest("network")], [0.5, NaN])
  const history = M.addHistory([], r)
  assert.strictEqual(M.addHistory(history, M.reading({}, null)), history, "a sample without a time changes nothing")
})
