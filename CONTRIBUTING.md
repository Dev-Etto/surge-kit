# Contributing to surge-kit

Thanks for your interest in contributing! This guide explains how to run the project, how branches and commits are organized, and how to open a pull request.

By taking part you agree to follow the [code of conduct](CODE_OF_CONDUCT.md). To report a security problem, follow [SECURITY.md](SECURITY.md) instead of opening an issue. Questions go to [Discussions](https://github.com/Dev-Etto/surge-kit/discussions).

## Prerequisites

- [Node.js](https://nodejs.org/) at the version in `.nvmrc`. With [nvm](https://github.com/nvm-sh/nvm):

  ```bash
  nvm use
  ```

- npm (comes with Node.js).

## Running the project

```bash
git clone https://github.com/Dev-Etto/surge-kit.git
cd surge-kit
npm ci
```

| Command             | What it does                                                        |
| ------------------- | ------------------------------------------------------------------- |
| `npm run lint`      | Runs ESLint and checks that every public export is documented       |
| `npm test`          | Runs the Jest test suite; coverage must stay at 100%                |
| `npm run build`     | Compiles the library to `dist/` (CommonJS + typings)                |
| `npm run docs`      | Builds the API reference with TypeDoc into `site/`                  |
| `npm run changeset` | Describes your change for the changelog (see [RELEASING.md](RELEASING.md)) |

CI runs them on Node 22 and 24 for every push and pull request, then installs the packed package and loads it from CommonJS and ESM. Run them before opening a pull request.

## Branches and commits

The project uses git-flow:

- `develop` is the default branch and the target of every pull request.
- Work on `feature/*` or `fix/*` branches created from `develop`.
- `main` only receives releases, through `release/vX.Y.Z` branches. [RELEASING.md](RELEASING.md) describes the process.

Commit messages and pull request titles follow [Conventional Commits](https://www.conventionalcommits.org/): `feat:`, `fix:`, `docs:`, `test:`, `ci:`, `chore:`, `refactor:`.

## Pull requests

1. Fork the repository and create a branch from `develop`: `git checkout -b feature/my-feature develop`.
2. Make your changes in `src/`.
3. Add tests. A new feature needs tests, and a bug fix needs a test that fails without the fix. Tests sit next to the code (`*.test.ts`) and use `jest.useFakeTimers()`. Call `relay.cleanup()` and `Relay.clearDefault()` in `afterEach`.
4. If the public API changes, update both `README.md` and `README.pt-BR.md`, and document new exports with JSDoc.
5. If the change reaches users, add a changeset with `npm run changeset`.
6. Open the pull request against `develop` and fill in the template.

## Code style

- Zero runtime dependencies: only Node.js built-ins may be imported.
- New decorators pick a rank in the layer pipeline (`src/decorators/pipeline.ts`) and are re-exported from `src/decorators/index.ts`.
- New error classes go in `src/errors.ts` and set `this.name`.
- Option validation throws a `TypeError` at decoration time.
