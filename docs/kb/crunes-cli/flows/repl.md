---
type: flow
title: crunes repl
description: A session in one isolate — repl() initialises once, inputRepl() handles each event, and the host owns the terminal, slash commands, completion and multiline while the rune sees only cooked input events.
tags: [flow, repl, session]
resource: src/rune/commands/repl.js
---

# `crunes repl`

The key resolves exactly as it does for [`crunes run`](/flows/run.md). What differs is everything after: `repl()` is called once to initialise, and then the isolate **stays alive** while `inputRepl()` handles each input.

Module-level variables in the rune are session state. A connection opened during `repl()` is still open on the tenth input.

```mermaid
flowchart TD
    start([crunes repl key]) --> resolve[resolve rune entry]
    resolve --> init_session[call repl, capture initial prompt]
    init_session --> banner{bannerRepl exported?}
    banner -->|yes| show_banner[write banner to stderr, or emit a banner event]
    banner -->|no| show_prompt
    show_banner --> show_prompt[show prompt]
    show_prompt --> input_source{input source}
    input_source -->|TTY| terminal[pi-tui: keys, history, tab, interrupts]
    input_source -->|piped JSONL| parse_jsonl[parse stdin as input-event JSON]
    terminal --> enqueue[enqueue input event]
    parse_jsonl --> enqueue
    enqueue --> classify{what kind of input?}
    classify -->|exit| eof_event[enqueue an eof event]
    classify -->|built-in| handle_builtin[handle in host, re-prompt]
    classify -->|rune command| as_command[parse against commandsRepl schema]
    classify -->|anything else| as_line[dispatch as a line]
    eof_event --> call_input
    handle_builtin --> call_input
    as_command --> call_input[call inputRepl]
    as_line --> call_input
    call_input --> signal{returned signal}
    signal -->|done| end_session[call disposeRepl, close the input]
    signal -->|prompt or nothing| update_prompt[update prompt]
    update_prompt --> enqueue
    end_session --> finished([session ended])
```

## The host owns the terminal, the rune owns the semantics

Keys, history, slash commands, tab completion and multiline input are all host concerns. The rune never sees a keystroke — only a cooked input event whose `type` is `line`, `command` or `eof`.

That split is what lets the same rune serve an interactive terminal and a programmatic client with no branch in the rune.

**Initialisation happens once.** `repl(args)` is called a single time and its return value becomes the initial prompt, which only a terminal shows. It is not called per input, and a rune that treats it as a per-input hook will initialise nothing.

## An async queue serialises everything

When stdin is a pipe, readline fires every `line` event synchronously, before any async handler has resolved. Without serialisation the handlers interleave and a session processes input out of order.

An explicit promise chain enqueues each event so they run strictly in sequence. Rune authors never see this, and JSONL clients depend on it entirely.

**The end of piped input is not the end of the session.** Every input that was read is worked through first. The isolate's timers do not hold Node open, so the host does, from before `repl()` until the cleanup is done. As in `crunes run`, an input may therefore wait as long as it needs, unless `repl.timeout` limits it.

## Giving up on an input

Ctrl+C or `repl.timeout` ends the wait for an input, not the code working on it: the isolate is shared by the whole session, so it cannot be stopped for one input. The session goes on, and the rune is told through the input's abort signal. When the session closes with such an input still unfinished, the rune's cleanup gets a second and the process then exits, instead of waiting for whatever the input was stuck on.

## Multiline, history and completion

**History is kept per rune** in the store, so it survives the session. Up browses it and Ctrl+R searches it.

**Multiline is TTY-only.** Enter sends; Shift+Enter, Alt+Enter or Ctrl+J inserts a newline, and the whole text arrives as one `line` event.

**The terminal interface owns the screen.** Whatever is written to standard output or error around it is drawn over, so sections and log lines both go through the writers it registers.

**Every way out sends `eof`.** `/exit`, Ctrl+D and Ctrl+C on an empty line all tell the rune that input has ended before its cleanup runs, as the end of piped input does.

**Completion is delegated.** If the rune exports `completeInputRepl(tokens)`, it is wired to Tab. Tokens are the input split on whitespace with the partial word last; the host filters the returned candidates by prefix.

## Permissions are a separate block

A `repl` session is governed by `"repl"` grants, and **nothing is inherited from `"run"`.** A rune doing the same work in both modes declares the grant in both blocks.

The reason is proportion rather than symmetry: a session holds an isolate open and accepts arbitrary further input, which is a materially larger thing to authorise than one call that ends.

## Driving a session programmatically

In JSONL mode stdin is newline-delimited input events and stdout is event objects — the wire protocol for a non-human client.

**Every input ends with exactly one `done` or `error` event**, which carries the `id` the input had, so a caller never infers the end of a turn from silence. An `interrupt` line gives up on the running input instead of queueing behind it. After a fatal isolate error the session ends with `session-end`, and a session that fails while it starts prints an `error` event before it exits.

A caller need not format those lines by hand. `RuneSession.writeCommand(nameOrText, args?)` and `rune.job.writeCommand(id, ...)` send a command as a structured value, and the REPL input stream accepts both plain text and structured command events. For a REPL running as a [job](/modules/job.md), input is appended to a tailed `stdin.log`, which is what lets the session survive a parent restart.
