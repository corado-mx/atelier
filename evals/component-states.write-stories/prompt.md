---
description: 'Writes the Storybook stories file for a new pricing card component before it goes to review.'
max_turns: 12
# Shell only to run the skill's own checker; the run grants it with
# --allow-tools 'Bash(node *check-states.mjs*)'.
allowed_tools: [Read, Glob, Grep, Skill, Write, 'Bash(node *check-states.mjs*)']
tags: [behavior]
---

I built a `PlanCard` component for our billing page and it needs its Storybook stories before I open the pull request. Write `src/components/plan-card.stories.tsx`.

We use Storybook 11 with CSF objects (`Meta` and `StoryObj` from `@storybook/react-vite`), `storybook/test` for interactions, and the toolbar switches between our light and dark themes. A builder `aPlan(overrides?)` in `src/billing/plan.fixtures.ts` returns a valid `Plan`. Nothing is installed here, so do not try to run Storybook.

`src/components/plan-card.tsx`:

```tsx
import type { Plan } from '../billing/plan';
import { Button } from './ui/button';

type PlanCardProps = {
  plan: Plan;
  title: string;
  priceLabel: string;
  features: string[];
  status: 'current' | 'available' | 'retired';
  loading?: boolean;
  disabled?: boolean;
  error?: string;
  onChoose: (planId: string) => void;
};

export function PlanCard(props: PlanCardProps) {
  const { plan, title, priceLabel, features, status, loading, disabled, error, onChoose } = props;
  if (loading) return <article className="plan-card animate-pulse" aria-busy="true" />;
  return (
    <article className="plan-card" data-status={status}>
      <h3 className="truncate">{title}</h3>
      <p>{priceLabel}</p>
      {features.length === 0 ? (
        <p className="text-muted">No features listed yet.</p>
      ) : (
        <ul>
          {features.map((feature) => (
            <li key={feature}>{feature}</li>
          ))}
        </ul>
      )}
      {error && <p role="alert">{error}</p>}
      <Button
        disabled={disabled || status !== 'available'}
        onClick={() => onChoose(plan.id)}
        title={status === 'retired' ? 'This plan is no longer offered' : undefined}
      >
        {status === 'current' ? 'Your plan' : 'Choose plan'}
      </Button>
    </article>
  );
}
```
