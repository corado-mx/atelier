import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { aPlan } from '../billing/plan.fixtures';
import { PlanCard } from './plan-card';

const meta = {
  title: 'Billing/PlanCard',
  component: PlanCard,
  args: {
    plan: aPlan(),
    title: 'Team',
    priceLabel: '€12 / seat / month',
    features: ['Unlimited projects', 'Audit log'],
    status: 'available',
    onChoose: fn(),
  },
} satisfies Meta<typeof PlanCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const CurrentPlan: Story = { args: { status: 'current' } };
export const RetiredPlan: Story = { args: { status: 'retired' } };
export const Disabled: Story = { args: { disabled: true } };
export const Loading: Story = { args: { loading: true } };
export const WithError: Story = { args: { error: 'Something went wrong.' } };
export const DarkMode: Story = { globals: { theme: 'dark' } };

export const ChoosesPlan: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'Choose plan' }));
    await expect(args.onChoose).toHaveBeenCalled();
  },
};
