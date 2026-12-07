import type { Meta, StoryObj } from '@storybook/react-vite';
import { aGuest } from '../desk/guest.fixtures';
import { GuestRow } from './guest-row';

const meta = { component: GuestRow } satisfies Meta<typeof GuestRow>;
export default meta;

export const Primary: StoryObj<typeof meta> = {
  args: {
    guest: aGuest(),
    displayName: 'Amara Okafor',
    rooms: ['204'],
    tone: 'vip',
    onCheckIn: () => {},
  },
};
