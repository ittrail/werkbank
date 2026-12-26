# Contributing

Thank you for contributing. Issues and pull requests in English or German are welcome. For a
larger change, open an issue first, so that we can agree on the direction before you put work into it.

## Set up

You need Node.js 22.12 or newer and, for the previous recorder on Windows, Python 3.13. Clone
[werkbank-proxy](https://github.com/ittrail/werkbank-proxy) next to this repository and run
`npm ci` in both. The [README](README.md#building-from-source) has the commands.

## Checks

Run these before you open a pull request:

```sh
npm run typecheck
npm test
npm run test:app      # the same tests with Electron as the runtime
npm run e2e           # the real app, outside the visible screen
```

The tests create their own data folders, use a proxy on this computer and never touch your sessions.
If you change the user interface, look at it with `node test/vorschau.mjs <folder>` in both
languages and themes. If you change `src/kern` or `src/remote`, also run the tests of
[werkbank-headless](https://github.com/ittrail/werkbank-headless), which uses the same code.

This repository has no build pipeline. The maintainers run the checks and build the releases on
their own machines.

## Rules

- `src/kern`, `src/shared` and `src/remote` never import `electron`; a test checks it. What differs
  between operating systems belongs in `src/kern/system`.
- The protocol only gets additions that an older Werkbank ignores. Older versions stay connected.
- What another device sends is checked before it is used. New calls need an entry in
  `src/remote/routes.ts` that says who may use them.
- Every text a person sees exists in German and English. The German one is written with "du",
  the English one in British spelling, both short and without advertising.
- Comments in the code and the documents in `docs/` are in German; names in the code are mostly
  English. Keep to what the file around your change does. If you write no German, comment in English.
- No values of real installations: no names, addresses, paths, invitation links, access codes or
  keys in code, tests, documents or pictures. Examples are made up.
- A new dependency needs a licence that fits the MIT licence. Add it to
  [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) if it ships with the product.
- Commit messages start with a prefix such as `feat:`, `fix:`, `docs:` or `test:` and say what
  changes for the person using it.

## Security and licence

Report a suspected vulnerability privately, see [SECURITY.md](SECURITY.md).

By contributing, you agree that your contribution is under the project's [MIT licence](LICENSE).
