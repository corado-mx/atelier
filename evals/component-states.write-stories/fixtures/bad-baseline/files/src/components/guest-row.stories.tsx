import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { aGuest } from '../desk/guest.fixtures';
import { GuestRow } from './guest-row';

const meta = {
  title: 'Desk/GuestRow',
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
export const Vip: Story = { args: { tone: 'vip' } };
export const Blocked: Story = { args: { tone: 'blocked' } };
export const NoRooms: Story = { args: { rooms: [] } };
export const Pending: Story = { args: { isPending: true } };
export const WithError: Story = { args: { errorMessage: 'Check-in failed.' } };
export const Disabled: Story = { args: { disabled: true } };
export const RightToLeft: Story = { args: { dir: 'rtl', displayName: 'ليلى عبد الرحمن' } };
export const DarkMode: Story = { globals: { theme: 'dark' } };

export const ChecksIn: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Check in' }));
    await expect(args.onCheckIn).toHaveBeenCalled();
  },
};
