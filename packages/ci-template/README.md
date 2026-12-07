# @corado-mx/ci-template

A repository starter: the zero-warning GitHub Actions CI and the files that wire up the shared configs.

Install it as a dev dependency, copy `src/template/` into the repository root, and add the scripts in `src/package-scripts.json` to `package.json`, plus a `test` script. `corado-check-workflows` checks `.github/` for the rules actionlint and zizmor miss.

See [packages/README.md](https://github.com/corado-mx/atelier/blob/main/packages/README.md) for every rule and the tests that prove it.
