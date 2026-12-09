# surge-kit

## 0.7.0

### Minor Changes

- b4cdf41: Require Node.js 22 or newer: Node.js 20 reached end of life in April 2026.
  
  Add an `exports` map to `package.json`. Import everything from `surge-kit`: deep imports such as `surge-kit/dist/relay` now fail with `ERR_PACKAGE_PATH_NOT_EXPORTED`.
  
  Document every public export; the API reference is published at https://dev-etto.github.io/surge-kit/.
