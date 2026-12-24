import { describe, expect, it } from 'vitest'
import { readTypes } from '../../src/docs/library-types.js'

const short = source => readTypes(source)?.members.map(m => `${m.kind} ${m.name}: ${m.signature.replace(/\s+/g, ' ')}`)

describe('the type file of a library', () => {
  it('gives the members of the exported object by their own names, and those of types with the type', () => {
    const { description, members } = readTypes(`
/**
 * Notebooks kept elsewhere.
 */
export const notes: {
  /**
   * Open one. Requires \`notes.open:<title>\` permission.
   * @param title its title; not { a path }
   */
  open(title: string): Promise<Note>
  open(title: string, options: {
    readOnly: true // no changes
  }): Promise<Note>;
  /** How many. */
  readonly count: number
}

export interface Note<T = string> extends Base {
  /** The text. */
  read?(from: number,
    to: number): Promise<T | null>
  onChange: (text: string) => void
  [key: string]: unknown
}
/** A or b. */
export type Kind =
  | 'a'
  | 'b'
export declare function late(): void
`)
    expect(description).toBe('Notebooks kept elsewhere.')
    expect(members.map(m => [m.name, m.kind, m.description.split('\n')[0], m.signature.replace(/\s+/g, ' ')])).toEqual([
      ['open', 'function', 'Open one. Requires `notes.open:<title>` permission.', 'notes.open(title: string): Promise<Note>'],
      ['open', 'function', '', 'notes.open(title: string, options: { readOnly: true }): Promise<Note>'],
      ['count', 'property', 'How many.', 'readonly notes.count: number'],
      ['Note', 'interface', '', 'interface Note<T = string> extends Base { read?(from: number, to: number): Promise<T | null> onChange: (text: string) => void [key: string]: unknown }'],
      ['Note.read', 'function', 'The text.', 'read?(from: number, to: number): Promise<T | null>'],
      ['Note.onChange', 'function', '', 'onChange: (text: string) => void'],
      ['Kind', 'type', 'A or b.', "type Kind = | 'a' | 'b'"],
      ['late', 'function', '', 'function late(): void'],
    ])
    expect(members[0].permissions).toEqual(['notes.open:<title>'])
    expect(members[1].permissions).toBeUndefined()
  })

  it('knows classes, namespaces, enums and several lines', () => {
    expect(short(`export class A { constructor(x: number); /** go */ static go(): void }
declare namespace n { function f(a: Record<
  string,
  number
>): void }
export enum E { One = 'a;b', Two }`)).toEqual([
      'class A: class A { constructor(x: number) static go(): void }', 'function A.constructor: constructor(x: number)', 'function A.go: static go(): void',
      'namespace n: namespace n { function f(a: Record< string, number >): void }', 'function n.f: function f(a: Record< string, number >): void',
      "enum E: enum E { One = 'a;b', Two }",
    ])
  })

  it('names members by their object when there are several, and leaves out what is private', () => {
    expect(short('export const a: { go(): void }\nexport const b: { go(): void }')).toEqual(['function a.go: a.go(): void', 'function b.go: b.go(): void'])
    expect(short('export class C { private x: number; protected y(): void; #z: 1; open(): void }')).toEqual([expect.stringContaining('class C'), 'function C.open: open(): void'])
  })

  it.each(['export * from "./other.js"', 'export const a: { b(: }', 'export = thing', '', 'export const a: { "x-y"(): void }', 'export const a: { (call: string): void }'])('is left whole when it cannot be read: %s', source => {
    expect(readTypes(source)).toBeNull()
  })
})
