import yargsParser from 'yargs-parser'
import { parseFlags } from './option-flags.js'

// Values stay as typed unless the schema declares a number: "1.10" and "007" are versions and ids,
// not 1.1 and 7. Options declared with a number type are still coerced.
// strip-dashed leaves only the name in camel case.
const YARGS_CONFIGURATION = { 'parse-numbers': false, 'parse-positional-numbers': false, 'strip-dashed': true }
const NUMBER_TYPES = ['number', 'integer']

export function buildYargsConfig(schema) {
  if (!schema) return {}
  const cfg = { alias: {}, boolean: [], number: [], string: [], default: {}, configuration: YARGS_CONFIGURATION }
  const options = (schema.options ?? []).map(opt => ({ ...opt, ...parseFlags(opt.flags), declaredType: opt.type }))
  for (const { flag, key, alias, negated, type: flagType, declaredType, def } of options) {
    if (negated) {
      // On unless --no-<name> is given, or left open when --<name> is an option too. Its short form
      // means "off", so it is no alias: parseWith() reads it.
      const name = flag.slice(3)
      if (alias) cfg.boolean.push(alias)
      if (options.some(o => o.key === key && !o.negated)) continue
      cfg.boolean.push(name)
      cfg.default[name] = true
      continue
    }
    const type = NUMBER_TYPES.includes(declaredType) ? 'number' : flagType
    if (alias) cfg.alias[alias] = flag
    if (type === 'boolean') cfg.boolean.push(flag)
    // With --no-<name> beside it, parseWith() makes the number: yargs-parser would make false a 0.
    else if (type === 'number' && !options.some(o => o.key === key && o.negated)) cfg.number.push(flag)
    else cfg.string.push(flag)
    if (def !== undefined) cfg.default[flag] = def
  }
  return cfg
}

/** Parse with a schema's options, each of which then has one name: its short form is dropped. */
function parseWith(rawArgs, schema) {
  const parsed = yargsParser(rawArgs, buildYargsConfig(schema))
  const options = schema.options.map(opt => ({ ...parseFlags(opt.flags), declaredType: opt.type }))
  for (const { key, alias, type, negated, declaredType } of options) {
    if ((type === 'number' || NUMBER_TYPES.includes(declaredType)) && options.some(o => o.key === key && o.negated)) {
      const number = value => (typeof value === 'string' ? toNumber(value) : value)
      if (parsed[key] !== undefined) parsed[key] = Array.isArray(parsed[key]) ? parsed[key].map(number) : number(parsed[key])
    }
    if (!alias || alias === key) continue
    if (negated && parsed[alias]) parsed[key] = false
    delete parsed[alias]
  }
  return parsed
}

// A value that is not a number is kept as typed, so validation can name it.
function toNumber(value) {
  const n = Number(value)
  return value !== '' && Number.isFinite(n) ? n : value
}

export function mapPositionals(parsed, positionals, offset = 0) {
  let consumedCount = 0
  parsed.$rest = []

  if (positionals && positionals.length > 0) {
    for (let i = 0; i < positionals.length; i++) {
      const spec = positionals[i].spec
      
      // 1. Check for variadic positional spec: e.g. <targets...> or [targets...]
      const varMatch = spec.match(/^[<\[]([a-zA-Z0-9_-]+)\.\.\.[>\]]$/)
      if (varMatch) {
        const key = varMatch[1]
        parsed[key] = parsed._.slice(i + offset)
        if (NUMBER_TYPES.includes(positionals[i].type)) parsed[key] = parsed[key].map(toNumber)
        consumedCount = parsed._.length // Consumes all remaining positionals
        break
      }
      
      // 2. Standard positional spec: e.g. <name> or [name]
      const match = spec.match(/^[<\[]([a-zA-Z0-9_-]+)[>\]]$/)
      if (match) {
        const key = match[1]
        const val = parsed._[i + offset]
        if (val !== undefined) {
          parsed[key] = NUMBER_TYPES.includes(positionals[i].type) ? toNumber(val) : val
          consumedCount = i + 1
        }
      }
    }
  }

  // 3. Any unconsumed positionals go to $rest
  parsed.$rest = parsed._.slice(offset + consumedCount)
}

export function parseArgs(rawArgs, schema) {
  if (!schema) {
    const parsed = yargsParser(rawArgs, { configuration: YARGS_CONFIGURATION })
    parsed.$raw = rawArgs
    return parsed
  }

  // 1. Recursive Command Resolution
  let currentSchema = schema
  const commandsMatched = []

  while (true) {
    // Accumulate all options configured from the root down to the current matched path
    const activeOptions = new Map()
    for (const opt of schema.options ?? []) {
      activeOptions.set(opt.flags, opt)
    }
    let temp = schema
    for (const name of commandsMatched) {
      temp = temp.commands.find(c => c.name === name)
      for (const opt of temp.options ?? []) {
        activeOptions.set(opt.flags, opt)
      }
    }

    const tempParsed = parseWith(rawArgs, { options: Array.from(activeOptions.values()) })
    const nextPosIndex = commandsMatched.length
    const nextArg = tempParsed._[nextPosIndex]

    if (nextArg && currentSchema.commands) {
      const match = currentSchema.commands.find(c => c.name === nextArg)
      if (match) {
        commandsMatched.push(nextArg)
        currentSchema = match
        continue
      }
    }
    break
  }

  // 2. Merge Option Hierarchies
  const optionsMap = new Map()
  for (const opt of schema.options ?? []) {
    optionsMap.set(opt.flags, opt)
  }

  let temp = schema
  for (const name of commandsMatched) {
    temp = temp.commands.find(c => c.name === name)
    for (const opt of temp.options ?? []) {
      optionsMap.set(opt.flags, opt) // child options override parent conflicts
    }
  }

  const parsed = parseWith(rawArgs, { options: Array.from(optionsMap.values()) })

  parsed.$raw = rawArgs

  // 3. Expose Unified Command Properties
  parsed.$command = commandsMatched.join(' ')
  parsed.$commands = commandsMatched

  // 4. Strip command tokens from args._ so it contains only data positionals
  parsed._ = parsed._.slice(commandsMatched.length)

  // 5. Map Named Positional Parameters (offset is now 0 since _ is already sliced)
  mapPositionals(parsed, currentSchema.positionals, 0)

  return parsed
}

