import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { aPlan } from '../billing/plan.fixtures';
import { PlanCard } from './plan-card';

const meta = {
  component: PlanCard,
  args: {
    plan: aPlan(),
    title: 'Team',
    priceLabel: '€12 per seat per month',
    features: ['Unlimited projects', 'Audit log', 'Single sign-on'],
    status: 'available',
    onChoose: fn(),
  },
} satisfies Meta<typeof PlanCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Current: Story = { args: { status: 'current' } };
export const Available: Story = { args: { status: 'available' } };
export const Retired: Story = { args: { status: 'retired' } };
export const Disabled: Story = { args: { disabled: true } };
export const Loading: Story = { args: { loading: true } };
export const ErrorMessage: Story = {
  args: { error: 'Could not change your plan. Your card was not charged.' },
};
export const Empty: Story = { args: { features: [] } };
export const LongText: Story = {
  args: {
    title: 'Entreprise internationale avec facturation consolidée et assistance prioritaire',
    priceLabel: '€1.249,00 par mois, facturé annuellement, taxes non comprises',
  },
};

export const Interactions: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const choose = canvas.getByRole('button', { name: 'Choose plan' });
    await userEvent.hover(choose);
    await userEvent.keyboard('{Tab}');
    await expect(choose).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(args.onChoose).toHaveBeenCalledWith(args.plan.id);
  },
};
