import { describe, it, expect, afterEach } from 'vitest'
import { render, renderSection, useColor } from '../../src/shared/render.js'

describe('render', () => {
  it('returns null for null input', () => {
    expect(render(null)).toBeNull()
  })

  it('returns markdown and text content verbatim', () => {
    expect(render({ type: 'markdown', content: 'hello' })).toBe('hello')
    expect(render({ type: 'text', content: 'raw text' })).toBe('raw text')
  })

  it('renders a tree node to box-drawing or ASCII under plain', () => {
    const root = {
      name: 'root',
      description: 'Root',
      children: [{ name: 'child', description: 'Child', children: [] }],
    }
    expect(render({ type: 'tree', root }, { plain: false })).toContain('└── child')
    expect(render({ type: 'tree', root }, { plain: true })).toContain('`-- child')
  })

  it('renders a table as aligned columns by default and TSV only when plain', () => {
    const data = {
      type: 'table',
      columns: ['Name', 'Status'],
      rows: [['alpha', 'ok'], ['beta-long-name', 'fail']],
    }
    expect(render(data, { plain: true })).toBe('Name\tStatus\nalpha\tok\nbeta-long-name\tfail')
    const aligned = render(data, { plain: false })
    expect(aligned).toContain('──────────────')
    expect(aligned).toContain('beta-long-name  fail')
    expect(aligned).not.toContain('\t')
    const narrow = render(data, { plain: false, width: 20 })
    expect(narrow).toContain('Name')
    expect(narrow).toContain('…')
  })

  it('renders kv with aligned keys', () => {
    const out = render({ type: 'kv', pairs: [['a', 1], ['longer', 2]] })
    expect(out).toBe('a       1\nlonger  2')
  })

  it('renders list as bulleted items', () => {
    expect(render({ type: 'list', items: ['one', 'two'] })).toBe('- one\n- two')
  })

  it('renders code and json', () => {
    expect(render({ type: 'code', content: 'const x = 1', lang: 'js' })).toBe('const x = 1')
    expect(render({ type: 'json', value: { a: 1 } })).toBe('{\n  "a": 1\n}')
  })

  it('throws on unknown section kind', () => {
    expect(() => render({ type: 'unknown' })).toThrow('Unknown section kind: "unknown"')
  })
})

describe('renderSection', () => {
  it('prints heading only when title is set', () => {
    const withTitle = renderSection({ title: 'My Title', name: 'my-name', data: { type: 'markdown', content: 'x' } })
    expect(withTitle).toBe('## My Title\nx')

    const noTitle = renderSection({ name: 'my-section', data: { type: 'markdown', content: 'x' } })
    expect(noTitle).toBe('x')
  })

  it('never prints attrs in text output', () => {
    const out = renderSection({
      name: 's',
      attrs: { lang: 'en', version: '2' },
      data: { type: 'markdown', content: 'x' },
    })
    expect(out).toBe('x')
  })

  it('returns null when no title and data is null', () => {
    expect(renderSection({ name: 's', data: null })).toBeNull()
  })

  it('matches snapshot for a titled markdown section', () => {
    expect(renderSection({
      title: 'Overview',
      name: 'overview',
      attrs: { generated: 'true' },
      data: { type: 'markdown', content: '**Hello world**' },
    })).toMatchSnapshot()
  })
})

describe('useColor', () => {
  const savedNoColor = process.env.NO_COLOR
  const savedForce = process.env.CLICOLOR_FORCE

  afterEach(() => {
    if (savedNoColor === undefined) delete process.env.NO_COLOR
    else process.env.NO_COLOR = savedNoColor
    if (savedForce === undefined) delete process.env.CLICOLOR_FORCE
    else process.env.CLICOLOR_FORCE = savedForce
  })

  it('respects NO_COLOR > CLICOLOR_FORCE', () => {
    process.env.CLICOLOR_FORCE = '1'
    delete process.env.NO_COLOR
    expect(useColor()).toBe(true)

    process.env.NO_COLOR = '1'
    expect(useColor()).toBe(false)
  })
})
