import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { aGuest } from '../desk/guest.fixtures';
import { GuestRow } from './guest-row';

const meta = {
  component: GuestRow,
  args: {
    guest: aGuest(),
    displayName: 'Amara Okafor',
    rooms: ['204'],
    tone: 'neutral',
    onCheckIn: fn(),
  },
} satisfies Meta<typeof GuestRow>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Neutral: Story = { args: { tone: 'neutral' } };
export const Vip: Story = { args: { tone: 'vip' } };
export const Blocked: Story = { args: { tone: 'blocked' } };
export const Empty: Story = { args: { rooms: [] } };
export const Loading: Story = { args: { isPending: true } };
export const ErrorMessage: Story = {
  args: { errorMessage: 'Check-in failed: the room is still being cleaned.' },
};
export const LongText: Story = {
  args: {
    displayName: 'Maria-Fernanda de los Ángeles Gutiérrez Villaseñor y Castellanos',
    rooms: ['1204', '1205', '1206'],
  },
};
export const Rtl: Story = { args: { dir: 'rtl', displayName: 'ليلى عبد الرحمن' } };
export const Disabled: Story = {
  args: { disabled: true },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('button', { name: 'Check in' })).toBeDisabled();
  },
};
export const Interactions: Story = {
  play: async ({ canvasElement, args }) => {
    const checkIn = within(canvasElement).getByRole('button', { name: 'Check in' });
    await userEvent.hover(checkIn);
    await userEvent.keyboard('{Tab}');
    await expect(checkIn).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(args.onCheckIn).toHaveBeenCalledWith(args.guest.id);
  },
};
