import type { Meta, StoryObj } from '@storybook/react-vite';
import { aPlan } from '../billing/plan.fixtures';
import { PlanCard } from './plan-card';

const meta = { component: PlanCard } satisfies Meta<typeof PlanCard>;
export default meta;

export const Primary: StoryObj<typeof meta> = {
  args: {
    plan: aPlan(),
    title: 'Team',
    priceLabel: '€12',
    features: [],
    status: 'available',
    onChoose: () => {},
  },
};
