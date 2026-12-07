// The rule table: every rule the guard runs, in order. Profile rules (platform, app-python) are
// added here with their profile; the engine runs them only where that profile is installed, and
// the registration generator matches the tools they read.

import { protectDefaultBranch, ticketBranch } from './branches.ts';
import { ruleCard } from './rule-card.ts';
import type { Rule } from './types.ts';

/** Every rule, in the order the design's hook table lists them. */
export const RULES: readonly Rule[] = [ruleCard, protectDefaultBranch, ticketBranch];
