import { ExprError } from '../errors.ts';

export type TokenKind = 'number' | 'string' | 'ident' | 'keyword' | 'punct' | 'eof';

export interface Token {
  kind: TokenKind;
  value: string;
  pos: number;
}

const KEYWORDS: ReadonlySet<string> = new Set(['and', 'or', 'not', 'if', 'then', 'else', 'true', 'false', 'null']);
// Longer operators first, so that '=>' and '==' win over '='-prefixed matches.
const PUNCTUATION = ['=>', '==', '!=', '<=', '>=', '<', '>', '+', '-', '*', '/', '(', ')', '[', ']', '{', '}', ',', '.', ':'];

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const match = /^[0-9]+(\.[0-9]+)?/.exec(source.slice(i))!;
      tokens.push({ kind: 'number', value: match[0], pos: i });
      i += match[0].length;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const end = source.indexOf(ch, i + 1);
      if (end < 0) throw new ExprError(`Zeichenkette ab Position ${i} nicht geschlossen in: ${source}`);
      tokens.push({ kind: 'string', value: source.slice(i + 1, end), pos: i });
      i = end + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i))!;
      tokens.push({ kind: KEYWORDS.has(match[0]) ? 'keyword' : 'ident', value: match[0], pos: i });
      i += match[0].length;
      continue;
    }
    const punct = PUNCTUATION.find((candidate) => source.startsWith(candidate, i));
    if (!punct) throw new ExprError(`Unerwartetes Zeichen '${ch}' an Position ${i} in: ${source}`);
    tokens.push({ kind: 'punct', value: punct, pos: i });
    i += punct.length;
  }
  tokens.push({ kind: 'eof', value: '', pos: source.length });
  return tokens;
}
