/** Builds, inside the isolate, the `builder` that args(), argsRepl() and commandsRepl() receive. */
const BUILDER = `(() => {
  const createBuilder = (describe) => {
    const options = [], positionals = [], examples = [], commands = []
    const settings = {}
    const builder = {
      option(flags, description, def) { options.push({ flags, description, def }); return builder },
      positional(spec, description)   { positionals.push({ spec, description }); return builder },
      example(usage, description)     { examples.push({ usage, description }); return builder },
      command(name, description, callback) {
        const sub = createBuilder({ name, description })
        if (typeof callback === 'function') callback(sub)
        commands.push(sub.build())
        return builder
      },
      allowUnknownOptions() { settings.allowUnknownOptions = true; return builder },
      build() { return { ...describe, ...settings, options, positionals, examples, commands } },
    }
    return builder
  }
  return createBuilder({})
})()`

/**
 * The schema a rune declares with `exportName` ('args', 'argsRepl' or 'commandsRepl'), or null when
 * it has no such export. Functions cannot leave the isolate, so the builder is built inside it.
 * Only commands count in commandsRepl(); anything else declared at its top level is left out.
 */
export async function extractSchema(context, exportName, { timeout } = {}) {
  const target = `__crunes_${exportName}`
  if (!await context.eval(`typeof ${target} !== "undefined"`)) return null
  return context.evalClosure(
    `return (async () => {
      const res = await ${target}(${BUILDER})
      if (typeof res?.build !== 'function') return res
      const schema = res.build()
      return $0 ? { commands: schema.commands } : schema
    })()`,
    [exportName === 'commandsRepl'],
    { ...(timeout != null && { timeout }), result: { promise: true, copy: true } }
  )
}
