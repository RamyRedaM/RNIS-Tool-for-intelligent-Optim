/**
 * Safe recursive-descent expression parser and AST interpreter (Section 18).
 * Never uses eval() or new Function(). Null propagates cleanly. Division by zero returns null.
 */

export type ExprValue = number | string | boolean | null | ExprValue[];

type TokenType = 'num' | 'str' | 'ident' | 'field' | 'op' | 'lparen' | 'rparen' | 'comma' | 'eof';
interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

const MAX_EXPR_LENGTH = 500;
const MAX_DEPTH = 32;

export class ExprError extends Error {
  constructor(message: string, public pos: number) {
    super(`${message} (at position ${pos})`);
    this.name = 'ExprError';
  }
}

export function tokenizeExpr(input: string): Token[] {
  if (input.length > MAX_EXPR_LENGTH) {
    throw new ExprError(`Expression exceeds max length (${MAX_EXPR_LENGTH})`, 0);
  }
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const start = i;
    if (ch === '(') { tokens.push({ type: 'lparen', value: '(', pos: start }); i++; continue; }
    if (ch === ')') { tokens.push({ type: 'rparen', value: ')', pos: start }); i++; continue; }
    if (ch === ',') { tokens.push({ type: 'comma', value: ',', pos: start }); i++; continue; }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      let str = '';
      while (i < input.length && input[i] !== quote) {
        if (input[i] === '\\' && i + 1 < input.length) {
          i++;
          str += input[i++];
        } else {
          str += input[i++];
        }
      }
      if (i >= input.length) throw new ExprError('Unterminated string literal', start);
      i++;
      tokens.push({ type: 'str', value: str, pos: start });
      continue;
    }
    if (ch === '[') {
      i++;
      let name = '';
      while (i < input.length && input[i] !== ']') {
        name += input[i++];
      }
      if (i >= input.length) throw new ExprError('Unterminated field bracket "]"', start);
      i++;
      tokens.push({ type: 'field', value: name.trim(), pos: start });
      continue;
    }
    const two = input.slice(i, i + 2);
    if (two === '!=' || two === '<=' || two === '>=') {
      tokens.push({ type: 'op', value: two, pos: start });
      i += 2;
      continue;
    }
    if ('=<>+-*/&'.includes(ch)) {
      tokens.push({ type: 'op', value: ch, pos: start });
      i++;
      continue;
    }
    if (/\d/.test(ch) || (ch === '.' && /\d/.test(input[i + 1] ?? ''))) {
      let num = '';
      while (i < input.length && /[\d.]/.test(input[i])) {
        num += input[i++];
      }
      if (i < input.length && (input[i] === 'e' || input[i] === 'E')) {
        num += input[i++];
        if (input[i] === '+' || input[i] === '-') num += input[i++];
        while (i < input.length && /\d/.test(input[i])) num += input[i++];
      }
      if (!Number.isFinite(Number(num))) throw new ExprError(`Invalid number "${num}"`, start);
      tokens.push({ type: 'num', value: num, pos: start });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let id = '';
      while (i < input.length && /[A-Za-z0-9_.]/.test(input[i])) {
        id += input[i++];
      }
      tokens.push({ type: 'ident', value: id, pos: start });
      continue;
    }
    throw new ExprError(`Unexpected character "${ch}"`, start);
  }
  tokens.push({ type: 'eof', value: '', pos: i });
  return tokens;
}

type AstNode =
  | { kind: 'num'; value: number }
  | { kind: 'str'; value: string }
  | { kind: 'field'; name: string }
  | { kind: 'unary'; op: string; arg: AstNode }
  | { kind: 'binary'; op: string; left: AstNode; right: AstNode }
  | { kind: 'call'; name: string; args: AstNode[] };

export function parseExpr(input: string): AstNode {
  const tokens = tokenizeExpr(input);
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseOr(depth: number): AstNode {
    if (depth > MAX_DEPTH) throw new ExprError('Expression nesting too deep', peek().pos);
    let node = parseAnd(depth);
    while (peek().type === 'ident' && peek().value.toUpperCase() === 'OR') {
      consume();
      const right = parseAnd(depth);
      node = { kind: 'binary', op: 'OR', left: node, right };
    }
    return node;
  }

  function parseAnd(depth: number): AstNode {
    let node = parseNot(depth);
    while (peek().type === 'ident' && peek().value.toUpperCase() === 'AND') {
      consume();
      const right = parseNot(depth);
      node = { kind: 'binary', op: 'AND', left: node, right };
    }
    return node;
  }

  function parseNot(depth: number): AstNode {
    if (depth > MAX_DEPTH) throw new ExprError('Expression nesting too deep', peek().pos);
    if (peek().type === 'ident' && peek().value.toUpperCase() === 'NOT') {
      consume();
      return { kind: 'unary', op: 'NOT', arg: parseNot(depth + 1) };
    }
    return parseCmp(depth);
  }

  function parseCmp(depth: number): AstNode {
    let node = parseAdd(depth);
    const t = peek();
    if (t.type === 'op' && ['=', '!=', '<', '<=', '>', '>='].includes(t.value)) {
      consume();
      const right = parseAdd(depth);
      node = { kind: 'binary', op: t.value, left: node, right };
    }
    return node;
  }

  function parseAdd(depth: number): AstNode {
    let node = parseMul(depth);
    while (peek().type === 'op' && ['+', '-', '&'].includes(peek().value)) {
      const op = consume().value;
      const right = parseMul(depth);
      node = { kind: 'binary', op, left: node, right };
    }
    return node;
  }

  function parseMul(depth: number): AstNode {
    let node = parseUnary(depth);
    while (peek().type === 'op' && ['*', '/'].includes(peek().value)) {
      const op = consume().value;
      const right = parseUnary(depth);
      node = { kind: 'binary', op, left: node, right };
    }
    return node;
  }

  function parseUnary(depth: number): AstNode {
    if (depth > MAX_DEPTH) throw new ExprError('Expression nesting too deep', peek().pos);
    if (peek().type === 'op' && peek().value === '-') {
      consume();
      return { kind: 'unary', op: '-', arg: parseUnary(depth + 1) };
    }
    return parsePrimary(depth);
  }

  function parsePrimary(depth: number): AstNode {
    if (depth > MAX_DEPTH) throw new ExprError('Expression nesting too deep', peek().pos);
    const t = peek();
    if (t.type === 'num') {
      consume();
      return { kind: 'num', value: Number(t.value) };
    }
    if (t.type === 'str') {
      consume();
      return { kind: 'str', value: t.value };
    }
    if (t.type === 'field') {
      consume();
      return { kind: 'field', name: t.value };
    }
    if (t.type === 'ident') {
      consume();
      if (peek().type === 'lparen') {
        consume();
        const args: AstNode[] = [];
        if (peek().type !== 'rparen') {
          args.push(parseOr(depth + 1));
          while (peek().type === 'comma') {
            consume();
            args.push(parseOr(depth + 1));
          }
        }
        if (peek().type !== 'rparen') throw new ExprError('Expected ")"', peek().pos);
        consume();
        return { kind: 'call', name: t.value.toUpperCase(), args };
      }
      if (t.value.toUpperCase() === 'NULL') return { kind: 'str', value: '__RNIS_NULL__' };
      if (t.value.toUpperCase() === 'TRUE') return { kind: 'num', value: 1 };
      if (t.value.toUpperCase() === 'FALSE') return { kind: 'num', value: 0 };
      return { kind: 'field', name: t.value };
    }
    if (t.type === 'lparen') {
      consume();
      const inner = parseOr(depth + 1);
      if (peek().type !== 'rparen') throw new ExprError('Expected ")"', peek().pos);
      consume();
      return inner;
    }
    throw new ExprError(`Unexpected token "${t.value || 'end of input'}"`, t.pos);
  }

  const ast = parseOr(0);
  if (peek().type !== 'eof') {
    throw new ExprError(`Unexpected trailing token "${peek().value}"`, peek().pos);
  }
  return ast;
}

function toNum(v: ExprValue): number | null {
  if (v === null || v === undefined || Array.isArray(v)) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = v.trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function toStr(v: ExprValue): string {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map(toStr).join(',');
  return String(v);
}

function flattenNums(args: ExprValue[]): number[] {
  const out: number[] = [];
  for (const a of args) {
    if (Array.isArray(a)) {
      for (const item of a) {
        const n = toNum(item);
        if (n !== null) out.push(n);
      }
    } else {
      const n = toNum(a);
      if (n !== null) out.push(n);
    }
  }
  return out;
}

export function evalAst(node: AstNode, ctx: Record<string, ExprValue>): ExprValue {
  switch (node.kind) {
    case 'num': return node.value;
    case 'str': return node.value === '__RNIS_NULL__' ? null : node.value;
    case 'field': {
      if (Object.prototype.hasOwnProperty.call(ctx, node.name)) return ctx[node.name];
      // Support case-insensitive lookup fallback
      const lower = node.name.toLowerCase();
      for (const k of Object.keys(ctx)) {
        if (k.toLowerCase() === lower) return ctx[k];
      }
      return null;
    }
    case 'unary': {
      const v = evalAst(node.arg, ctx);
      if (node.op === '-') {
        const n = toNum(v);
        return n === null ? null : -n;
      }
      if (node.op === 'NOT') {
        if (v === null) return null;
        return !v;
      }
      return null;
    }
    case 'binary': {
      const l = evalAst(node.left, ctx);
      const r = evalAst(node.right, ctx);
      switch (node.op) {
        case '&': return `${toStr(l)}${toStr(r)}`;
        case '+': {
          const ln = toNum(l), rn = toNum(r);
          return ln === null || rn === null ? null : ln + rn;
        }
        case '-': {
          const ln = toNum(l), rn = toNum(r);
          return ln === null || rn === null ? null : ln - rn;
        }
        case '*': {
          const ln = toNum(l), rn = toNum(r);
          return ln === null || rn === null ? null : ln * rn;
        }
        case '/': {
          const ln = toNum(l), rn = toNum(r);
          if (ln === null || rn === null || rn === 0) return null;
          return ln / rn;
        }
        case 'AND': return l === null || r === null ? null : Boolean(l) && Boolean(r);
        case 'OR': return l === null || r === null ? null : Boolean(l) || Boolean(r);
        case '=': return l === null || r === null ? null : (toNum(l) !== null && toNum(r) !== null ? toNum(l) === toNum(r) : toStr(l) === toStr(r));
        case '!=': return l === null || r === null ? null : (toNum(l) !== null && toNum(r) !== null ? toNum(l) !== toNum(r) : toStr(l) !== toStr(r));
        case '<': { const ln = toNum(l), rn = toNum(r); return ln === null || rn === null ? null : ln < rn; }
        case '<=': { const ln = toNum(l), rn = toNum(r); return ln === null || rn === null ? null : ln <= rn; }
        case '>': { const ln = toNum(l), rn = toNum(r); return ln === null || rn === null ? null : ln > rn; }
        case '>=': { const ln = toNum(l), rn = toNum(r); return ln === null || rn === null ? null : ln >= rn; }
      }
      return null;
    }
    case 'call': {
      const name = node.name;
      if (name === 'IF') {
        const cond = evalAst(node.args[0], ctx);
        return cond ? evalAst(node.args[1], ctx) : (node.args[2] ? evalAst(node.args[2], ctx) : null);
      }
      const args = node.args.map(a => evalAst(a, ctx));
      switch (name) {
        case 'SUM': { const ns = flattenNums(args); return ns.length ? ns.reduce((a, b) => a + b, 0) : null; }
        case 'AVG': { const ns = flattenNums(args); return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : null; }
        case 'MIN': { const ns = flattenNums(args); return ns.length ? ns.reduce((a, b) => Math.min(a, b)) : null; }
        case 'MAX': { const ns = flattenNums(args); return ns.length ? ns.reduce((a, b) => Math.max(a, b)) : null; }
        case 'COUNT': return flattenNums(args).length;
        case 'PCTL': {
          const arr = Array.isArray(args[0]) ? flattenNums([args[0]]) : [];
          const p = toNum(args[1]);
          if (!arr.length || p === null) return null;
          arr.sort((a, b) => a - b);
          const idx = (Math.max(0, Math.min(100, p)) / 100) * (arr.length - 1);
          const lo = Math.floor(idx), hi = Math.ceil(idx);
          return arr[lo] + (arr[hi] - arr[lo]) * (idx - lo);
        }
        case 'DIV': {
          const a = toNum(args[0]), b = toNum(args[1]);
          if (a === null || b === null || b === 0) return null;
          return a / b;
        }
        case 'ISNULL': return args[0] === null || args[0] === undefined;
        case 'COALESCE': {
          for (const a of args) {
            if (a !== null && a !== undefined && a !== '') return a;
          }
          return null;
        }
        case 'ABS': { const a = toNum(args[0]); return a === null ? null : Math.abs(a); }
        case 'ROUND': {
          const a = toNum(args[0]);
          const d = toNum(args[1]) ?? 0;
          if (a === null) return null;
          const m = Math.pow(10, Math.max(0, Math.min(10, d)));
          return Math.round(a * m) / m;
        }
        case 'LOG10': { const a = toNum(args[0]); return a === null || a <= 0 ? null : Math.log10(a); }
        case 'LEFT': return args[0] === null ? null : toStr(args[0]).slice(0, Math.max(0, toNum(args[1]) ?? 0));
        case 'RIGHT': {
          if (args[0] === null) return null;
          const n = Math.max(0, toNum(args[1]) ?? 0);
          return n === 0 ? '' : toStr(args[0]).slice(-n);
        }
        case 'MID': {
          if (args[0] === null) return null;
          const start = Math.max(0, (toNum(args[1]) ?? 1) - 1);
          const len = Math.max(0, toNum(args[2]) ?? 0);
          return toStr(args[0]).slice(start, start + len);
        }
        case 'LEN': return args[0] === null ? null : toStr(args[0]).length;
        case 'UPPER': return args[0] === null ? null : toStr(args[0]).toUpperCase();
        case 'TRIM': return args[0] === null ? null : toStr(args[0]).trim();
        case 'CONCAT': return args.map(toStr).join('');
        case 'SPLIT': {
          if (args[0] === null) return null;
          const parts = toStr(args[0]).split(toStr(args[1] ?? ','));
          if (args[2] !== undefined) {
            const idx = toNum(args[2]);
            return idx !== null && parts[idx] !== undefined ? parts[idx] : null;
          }
          return parts;
        }
        case 'REGEX': {
          if (args[0] === null || args[1] === null) return null;
          const pattern = toStr(args[1]);
          // Guard against pathological regex length / nested quantifiers (ReDoS safety)
          if (pattern.length > 100 || /(\+|\*|\{)\s*\)(\+|\*|\{)/.test(pattern)) return null;
          try {
            const re = new RegExp(pattern);
            return re.test(toStr(args[0]));
          } catch {
            return null;
          }
        }
        case 'TONUMBER': return toNum(args[0]);
        case 'LOOKUP': {
          // LOOKUP(val, key1, res1, key2, res2, ..., default)
          const target = args[0];
          for (let i = 1; i + 1 < args.length; i += 2) {
            if (toStr(target) === toStr(args[i])) return args[i + 1];
          }
          return args.length % 2 === 0 ? args[args.length - 1] : null;
        }
        default:
          throw new ExprError(`Unknown function "${name}"`, 0);
      }
    }
  }
}

export function evaluateExpression(expr: string, ctx: Record<string, ExprValue>): ExprValue {
  const ast = parseExpr(expr);
  return evalAst(ast, ctx);
}

/** Field names used by an expression, for example to find the counters a KPI needs. */
export function exprFields(expr: string): string[] {
  const out = new Set<string>();
  const walk = (n: AstNode): void => {
    if (n.kind === 'field') out.add(n.name);
    else if (n.kind === 'unary') walk(n.arg);
    else if (n.kind === 'binary') { walk(n.left); walk(n.right); }
    else if (n.kind === 'call') n.args.forEach(walk);
  };
  walk(parseExpr(expr));
  return [...out];
}
