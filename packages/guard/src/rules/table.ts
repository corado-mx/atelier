// The rule table: every rule the guard runs, in order. Profile rules (platform, app-python) are
// added here with their profile; the engine runs them only where that profile is installed, and
// the registration generator matches the tools they read.

import { accountIdentity, accountNotice } from './account.ts';
import { lintAfterEdit, workflowAfterEdit } from './after-edit.ts';
import { protectDefaultBranch, ticketBranch } from './branches.ts';
import { noInteractive } from './interactive.ts';
import { noBypass } from './local-gates.ts';
import { ruleCard } from './rule-card.ts';
import { commitSecrets, secretPrinting } from './secrets.ts';
import { selfProtection } from './self-protection.ts';
import { stopGate } from './stop-gate.ts';
import type { Rule } from './types.ts';

/** Every rule, in the order the design's hook table lists them. */
export const RULES: readonly Rule[] = [
  ruleCard,
  selfProtection,
  protectDefaultBranch,
  commitSecrets,
  secretPrinting,
  accountIdentity,
  accountNotice,
  ticketBranch,
  noBypass,
  noInteractive,
  lintAfterEdit,
  workflowAfterEdit,
  stopGate,
];
