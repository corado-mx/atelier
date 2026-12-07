/** Colors a badge can have. */
export const Color = { red: 'red', green: 'green' } as const;

/** One badge color. */
export type Color = (typeof Color)[keyof typeof Color];
