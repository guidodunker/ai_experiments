import { ExprError } from '../errors.ts';
import { FUNCTIONS, type BinaryOp, type Expr } from './ast.ts';
import { tokenize, type Token } from './lexer.ts';

const COMPARISON: ReadonlySet<string> = new Set(['==', '!=', '<', '<=', '>', '>=']);

export function parseExpr(source: string): Expr {
  const parser = new Parser(source, tokenize(source));
  const expr = parser.expression();
  parser.expectEnd();
  return expr;
}

class Parser {
  readonly #source: string;
  readonly #tokens: Token[];
  #pos = 0;

  constructor(source: string, tokens: Token[]) {
    this.#source = source;
    this.#tokens = tokens;
  }

  expression(): Expr {
    const token = this.#peek();
    const following = this.#peek(1);
    if (token.kind === 'ident' && following.kind === 'punct' && following.value === '=>') {
      this.#pos += 2;
      return { kind: 'lambda', param: token.value, body: this.expression() };
    }
    if (this.#isKeyword('if')) {
      this.#pos++;
      const test = this.expression();
      this.#expectKeyword('then');
      const then = this.expression();
      this.#expectKeyword('else');
      return { kind: 'cond', test, then, else: this.expression() };
    }
    return this.#or();
  }

  expectEnd(): void {
    const token = this.#peek();
    if (token.kind !== 'eof') throw this.#error(token, 'Ende erwartet');
  }

  #or(): Expr {
    let left = this.#and();
    while (this.#isKeyword('or')) {
      this.#pos++;
      left = { kind: 'binary', op: 'or', left, right: this.#and() };
    }
    return left;
  }

  #and(): Expr {
    let left = this.#not();
    while (this.#isKeyword('and')) {
      this.#pos++;
      left = { kind: 'binary', op: 'and', left, right: this.#not() };
    }
    return left;
  }

  #not(): Expr {
    if (this.#isKeyword('not')) {
      this.#pos++;
      return { kind: 'unary', op: 'not', operand: this.#not() };
    }
    return this.#comparison();
  }

  #comparison(): Expr {
    const left = this.#additive();
    const token = this.#peek();
    if (token.kind === 'punct' && COMPARISON.has(token.value)) {
      this.#pos++;
      return { kind: 'binary', op: token.value as BinaryOp, left, right: this.#additive() };
    }
    return left;
  }

  #additive(): Expr {
    let left = this.#multiplicative();
    while (this.#isPunct('+') || this.#isPunct('-')) {
      const op = this.#next().value as BinaryOp;
      left = { kind: 'binary', op, left, right: this.#multiplicative() };
    }
    return left;
  }

  #multiplicative(): Expr {
    let left = this.#unary();
    while (this.#isPunct('*') || this.#isPunct('/')) {
      const op = this.#next().value as BinaryOp;
      left = { kind: 'binary', op, left, right: this.#unary() };
    }
    return left;
  }

  #unary(): Expr {
    if (this.#isPunct('-')) {
      this.#pos++;
      return { kind: 'unary', op: '-', operand: this.#unary() };
    }
    return this.#postfix();
  }

  #postfix(): Expr {
    let expr = this.#primary();
    for (;;) {
      if (this.#isPunct('.')) {
        this.#pos++;
        const field = this.#next();
        if (field.kind !== 'ident') throw this.#error(field, 'Feldname erwartet');
        expr = { kind: 'member', object: expr, field: field.value };
        continue;
      }
      if (this.#isPunct('[')) {
        this.#pos++;
        const index = this.expression();
        this.#expectPunct(']');
        expr = { kind: 'index', object: expr, index };
        continue;
      }
      return expr;
    }
  }

  #primary(): Expr {
    const token = this.#next();
    if (token.kind === 'number') return { kind: 'lit', value: Number(token.value) };
    if (token.kind === 'string') return { kind: 'lit', value: token.value };
    if (token.kind === 'keyword') {
      if (token.value === 'true') return { kind: 'lit', value: true };
      if (token.value === 'false') return { kind: 'lit', value: false };
      if (token.value === 'null') return { kind: 'lit', value: null };
    }
    if (token.kind === 'ident') return this.#isPunct('(') ? this.#call(token) : { kind: 'ident', name: token.value };
    if (token.kind === 'punct' && token.value === '(') {
      const inner = this.expression();
      this.#expectPunct(')');
      return inner;
    }
    if (token.kind === 'punct' && token.value === '[') return { kind: 'list', items: this.#sequence(']', () => this.expression()) };
    if (token.kind === 'punct' && token.value === '{') return { kind: 'object', entries: this.#sequence('}', () => this.#entry()) };
    throw this.#error(token, 'Ausdruck erwartet');
  }

  #call(name: Token): Expr {
    if (!FUNCTIONS.has(name.value)) throw this.#error(name, `Unbekannte Funktion ${name.value}`);
    this.#pos++;
    return { kind: 'call', fn: name.value, args: this.#sequence(')', () => this.expression()) };
  }

  #entry(): { key: string; value: Expr } {
    const key = this.#next();
    if (key.kind !== 'ident' && key.kind !== 'string' && key.kind !== 'keyword') throw this.#error(key, 'Feldname erwartet');
    this.#expectPunct(':');
    return { key: key.value, value: this.expression() };
  }

  #sequence<T>(close: string, item: () => T): T[] {
    const items: T[] = [];
    if (this.#isPunct(close)) {
      this.#pos++;
      return items;
    }
    for (;;) {
      items.push(item());
      if (this.#isPunct(',')) {
        this.#pos++;
        continue;
      }
      this.#expectPunct(close);
      return items;
    }
  }

  #peek(offset = 0): Token {
    return this.#tokens[Math.min(this.#pos + offset, this.#tokens.length - 1)]!;
  }

  #next(): Token {
    const token = this.#peek();
    if (token.kind !== 'eof') this.#pos++;
    return token;
  }

  #isPunct(value: string): boolean {
    const token = this.#peek();
    return token.kind === 'punct' && token.value === value;
  }

  #isKeyword(value: string): boolean {
    const token = this.#peek();
    return token.kind === 'keyword' && token.value === value;
  }

  #expectPunct(value: string): void {
    if (!this.#isPunct(value)) throw this.#error(this.#peek(), `'${value}' erwartet`);
    this.#pos++;
  }

  #expectKeyword(value: string): void {
    if (!this.#isKeyword(value)) throw this.#error(this.#peek(), `'${value}' erwartet`);
    this.#pos++;
  }

  #error(token: Token, message: string): ExprError {
    const found = token.kind === 'eof' ? 'Ende' : `'${token.value}'`;
    return new ExprError(`${message}, gefunden ${found} an Position ${token.pos} in: ${this.#source}`);
  }
}
