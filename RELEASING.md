# Releasing

surge-kit is versioned with [Changesets](https://github.com/changesets/changesets) and published to npm by the `Release` workflow when a `v*` tag is pushed. Versions follow [Semantic Versioning](https://semver.org/). While the version is `0.x`, a breaking change bumps the minor version.

## In every pull request

A pull request that changes the published package adds a changeset:

```bash
npm run changeset
```

Pick the bump (patch, minor or major) and write one or two lines for the changelog, from the user's point of view. Commit the file it creates in `.changeset/`. Changes that do not reach users (tests, CI, internal refactors) need none.

## Cutting a release

1. Create the release branch from `develop`:

   ```bash
   git checkout develop && git pull
   git checkout -b release/v0.7.0
   ```

2. Apply the changesets: this bumps `package.json`, writes `CHANGELOG.md` and updates the lockfile.

   ```bash
   npm run release:version
   ```

3. Open a pull request from `release/v0.7.0` to `main`. When CI is green, merge it, then merge `main` back into `develop`.

4. Tag the merge commit on `main` and push the tag:

   ```bash
   git checkout main && git pull
   git tag v0.7.0
   git push origin v0.7.0
   ```

The `Release` workflow checks that the tag is the version in `package.json`, runs lint, tests and build (`prepublishOnly`), publishes to npm with [provenance](https://docs.npmjs.com/generating-provenance-statements), creates the GitHub release with the changelog section as notes, and publishes the API reference to GitHub Pages. It skips `npm publish` when the version is already on npm, so a release that failed after publishing can be re-run safely.

## Pre-releases (`next`)

To try a version in a real project before releasing it:

```bash
npx changeset pre enter next
npm run release:version        # e.g. 0.7.0-next.0
```

Release it as above with the tag `v0.7.0-next.0`: a version with `-` is published with `--tag next`, so `npm install surge-kit` keeps installing the latest stable version, and `npm install surge-kit@next` installs the pre-release. Then leave pre mode and release the stable version:

```bash
npx changeset pre exit
npm run release:version
```

## One-time setup

- **npm:** releases authenticate with [trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC), so no npm token is stored anywhere. In the package settings on npmjs.com, add GitHub Actions as trusted publisher: repository `Dev-Etto/surge-kit`, workflow `release.yml`. Then, under publishing access, require two-factor authentication and disallow tokens.
- **GitHub Pages:** in Settings → Pages, set the source to **GitHub Actions**. Run the `Docs` workflow by hand to publish the site before the next release.
