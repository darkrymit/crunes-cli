/** Create and emit context sections from a rune */
declare namespace section {
  export type SectionData =
    | { type: 'markdown'; content: string }
    | { type: 'text'; content: string }
    | { type: 'tree'; root: { name: string; description: string; children?: any[] } }
    | { type: 'table'; columns: string[]; rows: unknown[][] }
    | { type: 'kv'; pairs: [string, unknown][] }
    | { type: 'list'; items: string[] }
    | { type: 'code'; content: string; lang?: string }
    | { type: 'json'; value: unknown };

  /**
   * Creates a section object to be returned or emitted by a rune.
   *
   * @param name   Unique section identifier used for filtering and JSON/JSONL output.
   * @param data   Section payload (`markdown`, `text`, `tree`, `table`, `kv`, `list`, `code`, or `json`).
   * @param opts   Optional metadata: `title` (opt-in text heading) and `attrs` (JSON/JSONL attributes).
   * @returns A section object ready to be returned or passed to `emit`.
   */
  export function create(
    name: string,
    data: SectionData,
    opts?: { title?: string; attrs?: Record<string, string> }
  ): RuneSection

  /**
   * Progressively emits a section during rune execution, before the rune returns.
   * Use this to stream partial results to the consumer in real time.
   *
   * @param section A section created with `section.create(...)`.
   */
  export function emit(section: RuneSection): void

  /**
   * Tests whether a section name matches one or more glob patterns.
   *
   * @param sectionName The section name to test.
   * @param patterns    One or more glob patterns (e.g. `['result*', 'summary']`).
   * @returns `true` if the name matches any pattern.
   */
  export function match(sectionName: string, patterns: string[]): boolean

  /**
   * Returns the active section filter passed via `--section` (or `-s`), or `null` if none.
   */
  export function selected(): string[] | null

}
