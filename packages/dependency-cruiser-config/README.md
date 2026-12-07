# @corado-mx/dependency-cruiser-config

dependency-cruiser rules: no circular imports, `src` never imports `test`, and a test kind imports only `src` and `test/src`.

```js
// .dependency-cruiser.mjs
import { depcruiseConfig } from '@corado-mx/dependency-cruiser-config';

export default depcruiseConfig;
```

See [packages/README.md](https://github.com/corado-mx/atelier/blob/main/packages/README.md) for every rule and the tests that prove it.
