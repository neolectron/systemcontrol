/** A Valve KeyValues (VDF/ACF) node: quoted keys mapping to strings or nested tables. */
// oxlint-disable-next-line systemcontrol/schema-data -- recursive, and the parser below is its boundary.
export interface Table {
  readonly [key: string]: string | Table;
}

/** Parses the text KeyValues format of Steam's `.vdf` and `.acf` files; tolerates `//` comments. */
export const parse = (text: string): Table => {
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|[{}]/g) ?? [];
  let position = 0;
  const table = (): Table => {
    const result: Record<string, string | Table> = {};
    while (position < tokens.length) {
      const token = tokens[position++];
      if (token === '}' || token === undefined) return result;
      const value = tokens[position++];
      const key = token.slice(1, -1);
      result[key] = value === '{' ? table() : (value ?? '""').slice(1, -1).replace(/\\(.)/g, '$1');
    }
    return result;
  };
  return table();
};

export const child = (table: Table, key: string): Table => {
  const value = table[key];
  return typeof value === 'object' ? value : {};
};

export const text = (table: Table, key: string): string | undefined => {
  const value = table[key];
  return typeof value === 'string' ? value : undefined;
};
