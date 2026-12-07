/** Colors a badge can have. */
// eslint-disable-next-line no-restricted-syntax -- the fixture shows a disable comment with a reason
export enum Color {
  Red,
}

/** A count that is set to text on purpose. */
// @ts-expect-error COR-111: the fixture assigns text to a number on purpose
export const count: number = 'one';
