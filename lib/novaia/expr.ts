// lib/novaia/expr.ts
//
// Évaluateur d'expressions mathématiques SÛR (aucun eval, aucune fonction JavaScript exposée) : « 2 sin(3x) + a·x² », « e^(-x) cos(5x) ».
// Écrit à la main : texte -> jetons -> arbre -> fonction (x, paramètres) -> nombre. Multiplication implicite (2x, 3sin x, x(x+1)),
// puissances (^, **, ², ³), π, √, fonctions usuelles (sin, cos, tan, exp, ln, log, sqrt, abs, arctan…).
// Fonctions pures, testables.

export class ExprError extends Error {}

type Fn1 = (v: number) => number;
const FUNCS: Record<string, Fn1> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, arcsin: Math.asin, acos: Math.acos, arccos: Math.acos, atan: Math.atan, arctan: Math.atan,
  sinh: Math.sinh, sh: Math.sinh, cosh: Math.cosh, ch: Math.cosh, tanh: Math.tanh, th: Math.tanh,
  exp: Math.exp, ln: Math.log, log: Math.log10, log10: Math.log10, log2: Math.log2, sqrt: Math.sqrt, abs: Math.abs,
  sign: Math.sign, floor: Math.floor, ceil: Math.ceil, cbrt: Math.cbrt,
};
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E };
const FN_NAMES = Object.keys(FUNCS).sort((a, b) => b.length - a.length);

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'fn'; v: string } | { t: 'op'; v: string };

/** Écriture « humaine » -> écriture normalisée. */
export function normalizeExpr(src: string): string {
  const sup: Record<string, string> = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '+' };
  let s = src
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]+/g, (m) => {
      const d = [...m].map((c) => sup[c]).join('');
      return /^\d+$/.test(d) ? '^' + d : '^(' + d + ')';
    })
    .replace(/[×·∙⋅]/g, '*')
    .replace(/[÷]/g, '/')
    .replace(/[−–—]/g, '-')
    .replace(/π/gi, 'pi')
    .replace(/√\s*\(/g, 'sqrt(')
    .replace(/√\s*([a-z0-9.]+)/gi, 'sqrt($1)')
    .replace(/\*\*/g, '^')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\\(?:left|right)/g, '')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .trim();
  s = s.replace(/^(?:f|g|h|y)\s*(?:\(\s*x\s*\))?\s*=\s*/i, '');
  return s;
}

function tokenize(s: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(c)) {
      const m = s.slice(i).match(/^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+(?![a-zA-Z]))?/);
      if (!m) throw new ExprError('nombre illisible');
      out.push({ t: 'num', v: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (/[a-zA-Z]/.test(c)) {
      const m = s.slice(i).match(/^[a-zA-Z]+/)!;
      let run = m[0].toLowerCase();
      i += m[0].length;
      // « sinx » -> sin x ; « ax » -> a x ; « xy » -> x y
      while (run.length) {
        const fn = FN_NAMES.find((n) => run.startsWith(n));
        if (fn) {
          out.push({ t: 'fn', v: fn });
          run = run.slice(fn.length);
        } else if (run === 'pi' || run.startsWith('pi')) {
          out.push({ t: 'id', v: 'pi' });
          run = run.slice(2);
        } else {
          out.push({ t: 'id', v: run[0] });
          run = run.slice(1);
        }
      }
      continue;
    }
    if ('+-*/^(),'.includes(c)) {
      out.push({ t: 'op', v: c });
      i++;
      continue;
    }
    if (c === '|') {
      out.push({ t: 'op', v: '|' });
      i++;
      continue;
    }
    throw new ExprError(`caractère « ${c} » non reconnu`);
  }
  return out;
}

type Ctx = { x: number; p: Record<string, number> };
type Node = (c: Ctx) => number;

export type Compiled = { fn: (x: number, p: Record<string, number>) => number; params: string[] };

export function compile(src: string): Compiled {
  const toks = tokenize(normalizeExpr(src));
  if (toks.length === 0) throw new ExprError('expression vide');
  if (toks.length > 200) throw new ExprError('expression trop longue');
  let k = 0;
  const params = new Set<string>();
  const peek = () => toks[k];
  const isOp = (v: string) => peek()?.t === 'op' && (peek() as { v: string }).v === v;

  let absDepth = 0; // dans |…| la barre fermante ne démarre pas une nouvelle multiplication
  const startsPrimary = (t: Tok | undefined) => !!t && (t.t === 'num' || t.t === 'id' || t.t === 'fn' || (t.t === 'op' && (t.v === '(' || (t.v === '|' && absDepth === 0))));

  function expr(): Node {
    let left = term();
    while (isOp('+') || isOp('-')) {
      const op = (toks[k++] as { v: string }).v;
      const right = term();
      const l = left;
      left = op === '+' ? (c) => l(c) + right(c) : (c) => l(c) - right(c);
    }
    return left;
  }
  function term(): Node {
    let left = unary();
    for (;;) {
      if (isOp('*') || isOp('/')) {
        const op = (toks[k++] as { v: string }).v;
        const right = unary();
        const l = left;
        left = op === '*' ? (c) => l(c) * right(c) : (c) => l(c) / right(c);
      } else if (startsPrimary(peek())) {
        const right = unary(); // multiplication implicite : 2x, x(x+1), 3 sin x
        const l = left;
        left = (c) => l(c) * right(c);
      } else return left;
    }
  }
  function unary(): Node {
    if (isOp('-')) {
      k++;
      const v = unary();
      return (c) => -v(c);
    }
    if (isOp('+')) {
      k++;
      return unary();
    }
    return power();
  }
  function power(): Node {
    const base = primary();
    if (isOp('^')) {
      k++;
      const ex = unary(); // exposant : x^-2, x^(1/2), associatif à droite
      return (c) => Math.pow(base(c), ex(c));
    }
    return base;
  }
  function primary(): Node {
    const t = toks[k++];
    if (!t) throw new ExprError('expression incomplète');
    if (t.t === 'num') {
      const v = t.v;
      return () => v;
    }
    if (t.t === 'fn') {
      const f = FUNCS[t.v];
      let arg: Node;
      if (isOp('(')) arg = primary();
      else if (startsPrimary(peek())) {
        // sin 3x = sin(3x), sin x cos x = sin(x)·cos(x) : l'argument sans parenthèses est un produit de nombres/variables
        let a = power();
        while (peek() && (peek()!.t === 'num' || peek()!.t === 'id')) {
          const r = power();
          const l = a;
          a = (c) => l(c) * r(c);
        }
        arg = a;
      }
      else throw new ExprError(`il manque l'argument de ${t.v}`);
      return (c) => f(arg(c));
    }
    if (t.t === 'id') {
      if (t.v === 'x') return (c) => c.x;
      if (t.v in CONSTS) {
        const v = CONSTS[t.v];
        return () => v;
      }
      if (!/^[a-z]$/.test(t.v)) throw new ExprError(`« ${t.v} » inconnu`);
      params.add(t.v);
      const name = t.v;
      return (c) => c.p[name] ?? 1;
    }
    if (t.v === '(') {
      const v = expr();
      if (!isOp(')')) throw new ExprError('parenthèse non fermée');
      k++;
      return v;
    }
    if (t.v === '|') {
      absDepth++;
      const v = expr();
      absDepth--;
      if (!isOp('|')) throw new ExprError('barre | non fermée');
      k++;
      return (c) => Math.abs(v(c));
    }
    throw new ExprError(`symbole « ${t.v} » inattendu`);
  }

  const root = expr();
  if (k < toks.length) throw new ExprError('fin d’expression inattendue');
  return { fn: (x, p) => root({ x, p }), params: [...params].sort() };
}

/** Une expression de x contient-elle vraiment la variable x ou une fonction ? (sert à ne pas prendre « 2+2 » pour une courbe) */
export function usesX(src: string): boolean {
  try {
    return tokenize(normalizeExpr(src)).some((t) => t.t === 'id' && t.v === 'x');
  } catch {
    return false;
  }
}
