// Events, abort signals and DOMException as the web standards define them. Runs inside the V8 isolate
// and is bundled into utils-bootstrap.js.

// The numbers are only for old code; a new kind of error has 0.
const LEGACY_CODES = Object.entries({
  IndexSizeError: 1, HierarchyRequestError: 3, WrongDocumentError: 4, InvalidCharacterError: 5, NoModificationAllowedError: 7,
  NotFoundError: 8, NotSupportedError: 9, InUseAttributeError: 10, InvalidStateError: 11, SyntaxError: 12, InvalidModificationError: 13,
  NamespaceError: 14, InvalidAccessError: 15, TypeMismatchError: 17, SecurityError: 18, NetworkError: 19, AbortError: 20,
  URLMismatchError: 21, QuotaExceededError: 22, TimeoutError: 23, InvalidNodeTypeError: 24, DataCloneError: 25,
})

export class DOMException extends Error {
  constructor(message = '', options = 'Error') {
    const { name = 'Error', ...rest } = typeof options === 'object' && options !== null ? options : { name: options }
    super(message, rest)
    Object.defineProperty(this, 'name', { value: String(name), configurable: true })
    Object.defineProperty(this, 'code', { value: LEGACY_CODES.find(([known]) => known === this.name)?.[1] ?? 0, configurable: true })
  }

  get [Symbol.toStringTag]() { return 'DOMException' }

  static {
    for (const [name, code] of LEGACY_CODES) {
      const constant = name.replace(/Error$/, '').replace('InUse', 'Inuse').replace(/(?<=[a-z])(?=[A-Z])|(?=[A-Z][a-z])\B/g, '_').toUpperCase() + '_ERR'
      Object.defineProperty(DOMException, constant, { value: code, enumerable: true })
    }
  }
}

// Set by the classes, for this file only.
let dispatch
let abortSignal
let newSignal

export class Event {
  #type
  #init
  #target = null
  #currentTarget = null
  #dispatching = false
  #passive = false
  #canceled = false
  #stopped = false
  #stoppedNow = false
  #createdAt = Date.now()

  static {
    dispatch = (event, target, listenersOf) => {
      if (event.#dispatching) throw new DOMException('The event is already being dispatched', 'InvalidStateError')
      event.#dispatching = true
      event.#target = event.#currentTarget = target
      if (!event.#stopped) {
        for (const listener of listenersOf(event.#type)) {
          if (listener.removed) continue
          if (listener.once) listener.remove()
          event.#passive = listener.passive
          try {
            const { callback } = listener
            if (typeof callback === 'function') callback.call(target, event)
            else callback.handleEvent(event)
          } catch (err) {
            // As in Node: the other listeners still run, and the error then ends the program.
            Promise.reject(err)
          }
          event.#passive = false
          if (event.#stoppedNow) break
        }
      }
      event.#dispatching = event.#stopped = event.#stoppedNow = false
      event.#currentTarget = null
      return !event.#canceled
    }
  }

  constructor(type, init = {}) {
    if (arguments.length === 0) throw new TypeError('Event: a type is needed')
    this.#type = String(type)
    this.#init = { bubbles: Boolean(init?.bubbles), cancelable: Boolean(init?.cancelable), composed: Boolean(init?.composed) }
  }

  get type() { return this.#type }
  get target() { return this.#target }
  get srcElement() { return this.#target }
  get currentTarget() { return this.#currentTarget }
  get eventPhase() { return this.#dispatching ? 2 : 0 }
  get bubbles() { return this.#init.bubbles }
  get cancelable() { return this.#init.cancelable }
  get composed() { return this.#init.composed }
  get defaultPrevented() { return this.#canceled }
  get returnValue() { return !this.#canceled }
  get cancelBubble() { return this.#stopped }
  get isTrusted() { return false }
  get timeStamp() { return performance.now() - (Date.now() - this.#createdAt) }
  composedPath() { return this.#dispatching ? [this.#currentTarget] : [] }
  preventDefault() { if (this.cancelable && !this.#passive) this.#canceled = true }
  stopPropagation() { this.#stopped = true }
  stopImmediatePropagation() { this.#stopped = this.#stoppedNow = true }
  get [Symbol.toStringTag]() { return 'Event' }
}

export class CustomEvent extends Event {
  #detail
  constructor(type, init = {}) {
    super(type, init)
    this.#detail = init?.detail ?? null
  }
  get detail() { return this.#detail }
  get [Symbol.toStringTag]() { return 'CustomEvent' }
}

export class EventTarget {
  #listeners = []

  addEventListener(type, callback, options) {
    if (callback === null || callback === undefined) return
    if (typeof callback !== 'function' && typeof callback !== 'object') throw new TypeError('addEventListener: the listener must be a function or an object with handleEvent()')
    const { capture = false, once = false, passive = false, signal } = typeof options === 'object' && options !== null ? options : { capture: options }
    if (signal !== undefined && !(signal instanceof AbortSignal)) throw new TypeError('addEventListener: signal must be an AbortSignal')
    if (signal?.aborted || this.#find(type, callback, capture)) return
    const listener = {
      type: String(type), callback, capture: Boolean(capture), once: Boolean(once), passive: Boolean(passive), removed: false,
      remove: () => {
        listener.removed = true
        this.#listeners = this.#listeners.filter(other => other !== listener)
      },
    }
    this.#listeners.push(listener)
    signal?.addEventListener('abort', listener.remove, { once: true })
  }

  removeEventListener(type, callback, options) {
    this.#find(type, callback, typeof options === 'object' && options !== null ? options.capture : options)?.remove()
  }

  dispatchEvent(event) {
    if (!(event instanceof Event)) throw new TypeError('dispatchEvent: an Event is needed')
    return dispatch(event, this, type => this.#listeners.filter(listener => listener.type === type))
  }

  #find(type, callback, capture) {
    return this.#listeners.find(l => l.type === String(type) && l.callback === callback && l.capture === Boolean(capture))
  }

  get [Symbol.toStringTag]() { return 'EventTarget' }
}

const CREATE = Symbol('create')

export class AbortSignal extends EventTarget {
  #aborted = false
  #reason = undefined
  #onabort = null
  #followers = new Set()
  #sources = []

  static {
    newSignal = () => new AbortSignal(CREATE)
    abortSignal = (signal, reason = new DOMException('This operation was aborted', 'AbortError')) => {
      if (signal.#aborted) return
      // Every signal that follows this one is aborted before the first listener hears of it.
      const all = [signal, ...signal.#followers].filter(one => !one.#aborted)
      for (const one of all) {
        one.#aborted = true
        one.#reason = reason
        one.#followers = new Set()
      }
      for (const one of all) one.dispatchEvent(new Event('abort'))
    }
  }

  constructor(key) {
    if (key !== CREATE) throw new TypeError('Illegal constructor')
    super()
  }

  static abort(reason) {
    const signal = newSignal()
    abortSignal(signal, reason)
    return signal
  }

  static timeout(ms) {
    const signal = newSignal()
    setTimeout(() => abortSignal(signal, new DOMException('The operation was aborted due to timeout', 'TimeoutError')), ms)
    return signal
  }

  static any(signals) {
    const sources = [...signals]
    if (!sources.every(source => source instanceof AbortSignal)) throw new TypeError('AbortSignal.any: every entry must be an AbortSignal')
    const signal = newSignal()
    const done = sources.find(source => source.#aborted)
    if (done) abortSignal(signal, done.#reason)
    else for (const source of sources) follow(source, signal)
    return signal

    // A signal made by any() is only ever aborted through its sources, so they are followed as well.
    function follow(source, follower) {
      source.#followers.add(follower)
      follower.#sources.push(source, ...source.#sources)
      for (const further of source.#sources) further.#followers.add(follower)
    }
  }

  get aborted() { return this.#aborted }
  get reason() { return this.#reason }
  get onabort() { return this.#onabort }
  set onabort(listener) {
    if (this.#onabort) this.removeEventListener('abort', this.#onabort)
    this.#onabort = typeof listener === 'function' ? listener : null
    this.addEventListener('abort', this.#onabort)
  }
  throwIfAborted() { if (this.#aborted) throw this.#reason }
  get [Symbol.toStringTag]() { return 'AbortSignal' }
}

export class AbortController {
  #signal = newSignal()
  get signal() { return this.#signal }
  abort(reason) { abortSignal(this.#signal, reason) }
  get [Symbol.toStringTag]() { return 'AbortController' }
}
