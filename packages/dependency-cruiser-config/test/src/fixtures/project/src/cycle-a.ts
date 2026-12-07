import { b } from './cycle-b.js';

export const a = (): string => `a${b}`;
