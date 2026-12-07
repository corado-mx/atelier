interface Row {
  name: string;
}

function rowFrom(value: unknown): Row {
  return value as Row;
}

export const row = rowFrom({ name: 'a' });
