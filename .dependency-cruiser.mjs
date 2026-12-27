import { depcruiseConfig } from '@corado-mx/dependency-cruiser-config';

export default {
  ...depcruiseConfig,
  options: {
    ...depcruiseConfig.options,
    // Fixtures break the rules on purpose; their own tests run them.
    exclude: { path: '(^|/)(node_modules|test/src/fixtures)/|^apps/' },
  },
};
