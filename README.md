# Capability OS

An evidence-based personal analytics engine. It scores progress only from things
that actually happened - git commits, files written, database rows, timestamped
photos - and refuses to accept self-reported input. No manual entry, no
"I felt productive today" slider. If there is no artifact, it did not happen.

Built solo in Node.js with zero runtime dependencies.

## Why it works this way

Most tracking apps let you type in your own score, which makes the score
worthless. This one reads evidence out of systems you already use and computes
the number for you. The only way to raise a metric is to do the work.

## What is inside

- **Spec-driven engine** (`lib/`) - scoring, rolling-window consistency,
  momentum decay, and append-only guarantees, all written against a formal
  spec (`capability-os-spec.md`).
- **Pluggable evidence adapters** - git commits, photo EXIF timestamps, a
  markdown vault, and an optional SQLite source. Each adapter has its own test
  suite.
- **A 10+ view dashboard** (`public/`) - vanilla JS, no framework.
- **Automated UI regression check** (`scripts/ui-check.mjs`) - syntax-checks the
  app JS, cross-checks CSS classes against the stylesheet, fetches every page and
  API looking for leaked `undefined` / `NaN`, then screenshots every page
  headless and captures console errors.

## Running it

Requires Node 22+ (uses the built-in `node:sqlite`, so there is nothing to
install).

```
cp config.example.json config.json   # point it at a repo you want scored
node server.mjs                      # http://localhost:4180
node --test 'test/*.test.mjs'        # run the test suite
```

## Note on data

`config.json`, the database, the vault, and the photo inbox are gitignored on
purpose. The engine is the product; the data is personal.
