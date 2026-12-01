// Property checker engine — explicit-state model checking with the project's own
// functions as the transitions. TypeScript port of the 100x skill's
// assets/property-checker.mjs (MIT, DeadInternetStudios/100x-engineer-skill),
// kept algorithm-for-algorithm identical so the ledger levels mean the same thing.
//
//   bun verify/check-<name>.ts [--json]
//   MAX_STATES=500000 MAX_DEPTH=40 bun verify/check-<name>.ts
//
// The six kinds of property, and where each one goes in the model:
//   state          init() and the shape of the state. Plain JSON data only, because states are compared as text.
//   transitions    actions[]. Each has pre (when it may run), apply (the project's own function, pure) and params.
//   preconditions  action.pre. The checker runs the real apply on every state and every parameter. It must accept when
//                  pre says yes and refuse (throw, or return the state unchanged) when pre says no.
//   postconditions action.post(before, after, param). Checked on every transition that the exploration finds.
//   invariants     invariants[]. Checked on every reachable state.
//   liveness       liveness[]. "From any state where from holds, a state where to holds is reached", decided under
//                  fairness. Liveness is decided only when the exploration was exhaustive.
//
// What the checks claim:
//   exhaustive   every reachable state of the model was visited. A pass is a proof for this model and these bounds.
//   bounded      the exploration stopped at MAX_STATES or MAX_DEPTH. A pass means no violation was found in what was
//                visited. It is not a proof, and every liveness line says "not decided".

export type CheckVerdict = boolean | string | undefined | null

export interface ModelAction<S, P = unknown> {
  name: string
  optional?: boolean
  refuses?: boolean
  params?: (state: S) => P[]
  pre: (state: S, param: P) => boolean
  apply: (state: S, param: P) => S
  post?: (before: S, after: S, param: P) => CheckVerdict
}

export interface LivenessProperty<S> {
  name: string
  fairness?: "strong" | "none"
  from: (state: S) => boolean
  to: (state: S) => boolean
}

export interface ModelSpec<S> {
  name: string
  assumptions: string[]
  init: () => S | S[]
  terminal?: (state: S) => boolean
  actions: Array<ModelAction<S, any>>
  invariants?: Array<{ name: string; holds: (state: S) => CheckVerdict }>
  liveness?: Array<LivenessProperty<S>>
}

interface CheckResult {
  name: string
  ok: boolean
  level: string
  detail: string
}

const num = (value: string | undefined, fallback: number): number =>
  value === undefined ? fallback : Number(value)
const MAX_STATES = num(process.env.MAX_STATES, 200000)
const MAX_DEPTH = num(process.env.MAX_DEPTH, Infinity)

const canon = (value: unknown): string =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item as Record<string, unknown>).sort().map((name) => [name, (item as Record<string, unknown>)[name]]))
      : item,
  )
const say = (value: unknown): string => {
  const text = JSON.stringify(value)
  return text && text.length > 150 ? `${text.slice(0, 147)}...` : (text ?? "")
}
const labelOf = (action: { name: string }, param: unknown): string =>
  param === undefined ? action.name : `${action.name}(${JSON.stringify(param)})`
const verdict = (value: CheckVerdict): string | null =>
  value === true || value === undefined || value === null ? null : typeof value === "string" ? value : "it is false"

export function runModel<S>(model: ModelSpec<S>): CheckResult[] {
  const keys: string[] = []
  const states: S[] = []
  const depths: number[] = []
  const out: Array<Array<[string, number]>> = []
  const parent: Array<[number, string] | null> = []
  const open: boolean[] = []
  const seen = new Map<string, number>()
  let truncated = false
  let transitions = 0

  const results = new Map<string, { ok: boolean; more: number; count: number; message?: string; labels?: string[]; at?: number | null }>()
  const register = (name: string) => {
    if (!results.has(name)) results.set(name, { ok: true, more: 0, count: 0 })
    return results.get(name)!
  }
  const fail = (name: string, message: string, at: number | null, extra?: string) => {
    const entry = register(name)
    if (!entry.ok) {
      entry.more += 1
      return
    }
    entry.ok = false
    entry.message = message
    entry.labels = at === null ? [] : [...pathTo(at), ...(extra ? [extra] : [])]
    entry.at = at
  }
  const pathTo = (index: number): string[] => {
    const labels: string[] = []
    for (let at = index; parent[at]; at = parent[at]![0]) labels.unshift(parent[at]![1])
    return labels
  }

  const discover = (state: S, from: number | null, label: string | null): number => {
    const key = canon(state)
    const known = seen.get(key)
    if (known !== undefined) return known
    if (states.length >= MAX_STATES) {
      truncated = true
      return -1
    }
    const index = states.length
    seen.set(key, index)
    keys.push(key)
    states.push(state)
    depths.push(from === null ? 0 : depths[from] + 1)
    out.push([])
    open.push(false)
    parent.push(from === null ? null : [from, label as string])
    return index
  }

  const initial = model.init()
  for (const state of Array.isArray(initial) ? initial : [initial]) discover(state, null, null)
  for (const invariant of model.invariants ?? []) register(`inv:${invariant.name}`)
  for (const action of model.actions) {
    register(`guard:${action.name}`)
    register(`post:${action.name}`)
  }
  register("pure")
  register("deadlock")
  register("coverage")
  const fired = new Set<string>()
  const terminal = model.terminal ?? (() => false)

  for (let i = 0; i < states.length; i += 1) {
    const state = states[i]
    for (const invariant of model.invariants ?? []) {
      const entry = register(`inv:${invariant.name}`)
      entry.count += 1
      const bad = verdict(invariant.holds(state))
      if (bad) fail(`inv:${invariant.name}`, bad, i)
    }
    if (depths[i] >= MAX_DEPTH) {
      open[i] = true
      truncated = true
      continue
    }
    let enabledCount = 0
    for (const action of model.actions) {
      for (const param of action.params ? action.params(state) : [undefined as unknown]) {
        const label = labelOf(action, param)
        if (action.pre(state, param)) {
          enabledCount += 1
          let next: S
          try {
            next = action.apply(state, param)
          } catch (error) {
            fail(`guard:${action.name}`, `the model allows ${label} but the implementation refused it: ${(error as Error).message}`, i, label)
            continue
          }
          register(`guard:${action.name}`).count += 1
          fired.add(action.name)
          if (canon(state) !== keys[i]) {
            fail("pure", `${label} changed the state it was given. Return a new state and leave the old one alone`, i, label)
            states[i] = JSON.parse(keys[i]) as S
          }
          const bad = action.post ? verdict(action.post(state, next, param)) : null
          register(`post:${action.name}`).count += 1
          if (bad) fail(`post:${action.name}`, bad, i, label)
          const target = discover(next, i, label)
          transitions += 1
          if (target === -1) open[i] = true
          else out[i].push([label, target])
        } else if (action.refuses !== false) {
          let applied: S | null = null
          try {
            applied = action.apply(state, param)
          } catch {
            register(`guard:${action.name}`).count += 1
            continue
          }
          if (canon(applied) === keys[i]) {
            register(`guard:${action.name}`).count += 1 // refused as the spec says
          } else {
            fail(`guard:${action.name}`, `the model forbids ${label} but the implementation accepted it and changed the state to ${say(applied)}`, i, label)
            const target = discover(applied, i, `!${label}`)
            transitions += 1
            if (target === -1) open[i] = true
            else out[i].push([`!${label}`, target])
          }
        }
      }
    }
    if (enabledCount === 0 && !terminal(state)) fail("deadlock", "no step is possible and the model does not call this a stopping point", i)
  }

  const exhaustive = !truncated
  const never = model.actions.filter((action) => !fired.has(action.name) && action.optional !== true).map((action) => action.name)
  if (never.length && exhaustive) fail("coverage", `these steps were never possible in any reachable state: ${never.join(", ")}. Check the model, or mark one optional`, null)

  // Liveness. Strong fairness: a run that avoids to forever must end in a closed set of states that all avoid to.
  const components = (allowed: (i: number) => boolean) => {
    const index = new Array<number>(states.length).fill(-1)
    const low = new Array<number>(states.length).fill(0)
    const onStack = new Array<boolean>(states.length).fill(false)
    const comp = new Array<number>(states.length).fill(-1)
    const stack: number[] = []
    const comps: number[][] = []
    let counter = 0
    for (let root = 0; root < states.length; root += 1) {
      if (!allowed(root) || index[root] !== -1) continue
      index[root] = low[root] = counter
      counter += 1
      stack.push(root)
      onStack[root] = true
      const work: Array<[number, number]> = [[root, 0]]
      while (work.length) {
        const frame = work[work.length - 1]
        const v = frame[0]
        if (frame[1] < out[v].length) {
          const w = out[v][frame[1]][1]
          frame[1] += 1
          if (!allowed(w)) continue
          if (index[w] === -1) {
            index[w] = low[w] = counter
            counter += 1
            stack.push(w)
            onStack[w] = true
            work.push([w, 0])
          } else if (onStack[w]) low[v] = Math.min(low[v], index[w])
        } else {
          work.pop()
          if (work.length) {
            const u = work[work.length - 1][0]
            low[u] = Math.min(low[u], low[v])
          }
          if (low[v] === index[v]) {
            const members: number[] = []
            let w: number
            do {
              w = stack.pop() as number
              onStack[w] = false
              comp[w] = comps.length
              members.push(w)
            } while (w !== v)
            comps.push(members)
          }
        }
      }
    }
    return { comp, comps }
  }

  const reverse: number[][] = states.map(() => [])
  states.forEach((_, i) => {
    for (const [, j] of out[i]) if (j >= 0) reverse[j].push(i)
  })
  let fullGraph: { comp: number[]; comps: number[][] } | null = null

  const checkLiveness = (property: LivenessProperty<S>) => {
    const name = `live:${property.name}`
    const entry = register(name)
    if (!exhaustive) {
      entry.ok = false
      entry.message = "not decided. The exploration stopped at a bound, so a state that looks stuck may only be unexplored. Raise MAX_STATES and MAX_DEPTH, or shrink the model"
      entry.labels = []
      entry.at = null
      return
    }
    const goal = states.map((state) => Boolean(property.to(state)))
    const starts = states.map((state, i) => !goal[i] && Boolean(property.from(state)))
    const count = states.filter((state) => property.from(state)).length
    entry.count = count
    if (count === 0) {
      entry.ok = false
      entry.message = "vacuous. No reachable state satisfies from, so nothing was checked"
      entry.labels = []
      entry.at = null
      return
    }
    const seeds = new Set<number>()
    if ((property.fairness ?? "strong") === "strong") {
      fullGraph = fullGraph ?? components(() => true)
      fullGraph.comps.forEach((members, id) => {
        const closed = members.every((v) => out[v].every(([, w]) => fullGraph!.comp[w] === id))
        if (closed && members.every((v) => !goal[v])) for (const v of members) seeds.add(v)
      })
    } else {
      const { comps } = components((v) => !goal[v])
      comps.forEach((members) => {
        const loops = members.length > 1 || out[members[0]].some(([, w]) => w === members[0])
        if (loops) for (const v of members) seeds.add(v)
      })
      states.forEach((_, v) => {
        if (!goal[v] && out[v].length === 0) seeds.add(v)
      })
    }
    const doomed = new Set<number>(seeds)
    const queue = [...seeds]
    while (queue.length) {
      const v = queue.shift() as number
      for (const u of reverse[v]) if (!goal[u] && !doomed.has(u)) {
        doomed.add(u)
        queue.push(u)
      }
    }
    const bad = starts.findIndex((isStart, i) => isStart && doomed.has(i))
    if (bad === -1) return
    const via = new Map<number, [number, string] | null>([[bad, null]])
    const walk = [bad]
    let trapped = seeds.has(bad) ? bad : -1
    for (let at = 0; at < walk.length && trapped === -1; at += 1) {
      for (const [label, w] of out[walk[at]]) {
        if (goal[w] || via.has(w)) continue
        via.set(w, [walk[at], label])
        walk.push(w)
        if (seeds.has(w)) {
          trapped = w
          break
        }
      }
    }
    const tail: string[] = []
    for (let at = trapped; via.get(at); at = via.get(at)![0]) tail.unshift(via.get(at)![1])
    entry.ok = false
    entry.message = `from ${say(states[bad])} the run can stay away from to forever. It gets stuck at ${say(states[trapped])}`
    entry.labels = [...pathTo(bad), ...tail]
    entry.at = trapped
  }
  for (const property of model.liveness ?? []) checkLiveness(property)

  const level = exhaustive ? "exhaustive" : "bounded"
  const deepest = depths.reduce((most, depth) => Math.max(most, depth), 0)
  const describe = (name: string, entry: { ok: boolean; more: number; count: number; message?: string; labels?: string[] }) => {
    if (!entry.ok) {
      const trace = entry.labels?.length ? " Steps: " + entry.labels.join(", ") + "." : ""
      const more = entry.more ? ` (and ${entry.more} more)` : ""
      return (entry.message ?? "it is false") + more + "." + trace
    }
    if (name.startsWith("inv:")) return `${entry.count} states checked, ${level}`
    if (name.startsWith("guard:")) return `${entry.count} enabled and refused cases agree with the implementation, ${level}`
    if (name.startsWith("post:")) return `${entry.count} transitions checked, ${level}`
    if (name === "pure") return "no apply changed its input"
    if (name === "deadlock") return `every state has a step or is a stopping point, ${level}`
    if (name === "coverage")
      return exhaustive ? `every step was possible somewhere, ${fired.size} of ${model.actions.length}` : `${fired.size} of ${model.actions.length} steps reached so far. Not decided on a bounded search`
    if (name.startsWith("live:")) return `holds from ${entry.count} states under ${(model.liveness?.find((p) => `live:${p.name}` === name)?.fairness ?? "strong")} fairness, exhaustive`
    return "ok"
  }
  const checks: CheckResult[] = [...results].map(([name, entry]) => ({
    name,
    ok: entry.ok,
    level: name.startsWith("live:") || exhaustive ? level : "bounded",
    detail: describe(name, entry),
  }))

  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ model: model.name, exhaustive, states: states.length, transitions, depth: deepest, assumptions: model.assumptions, checks }, null, 2))
  } else {
    console.log(`Model ${model.name}. ${states.length} states, ${transitions} transitions, deepest path ${deepest}.`)
    console.log(
      exhaustive
        ? "Exhaustive. Every reachable state was visited, so a pass is a proof for this model and these bounds."
        : `BOUNDED. The exploration stopped at ${MAX_STATES} states or depth ${MAX_DEPTH}. A pass means nothing was found in what was visited, not a proof.`,
    )
    for (const line of model.assumptions) console.log(`  assumes ${line}`)
    for (const check of checks) console.log(`${check.ok ? "pass" : "FAIL"}  ${check.name}. ${check.detail}`)
  }
  process.exitCode = checks.every((check) => check.ok) ? 0 : 1
  return checks
}
