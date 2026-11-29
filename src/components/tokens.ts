// Tap-to-fill helpers for touch screens: the options for one blank (right answers plus
// plausible distractors) and the tappable pieces of a predict-the-output answer.
// Kept pure (no React) so the Node content scripts could reuse them if they ever need to.

/**
 * Extra tokens that make believable wrong answers. Chosen to be near-misses of the
 * vocabulary each lesson family teaches (primitives, String methods, collection
 * methods), so a wrong pick teaches something, not just noise.
 */
const POOL: string[] = [
  "int",
  "double",
  "boolean",
  "char",
  "String",
  "var",
  "final",
  "static",
  "public",
  "private",
  "void",
  "length",
  "length()",
  "charAt()",
  "substring()",
  "indexOf()",
  "equals()",
  "equalsIgnoreCase()",
  "trim()",
  "toUpperCase()",
  "toLowerCase()",
  "isEmpty()",
  "contains()",
  "replace()",
  "split()",
  "compareTo()",
  "add()",
  "get()",
  "set()",
  "remove()",
  "size()",
  "contains()",
  "isEmpty()",
  "nextInt()",
  "nextLine()",
  "nextDouble()",
  "nextInt",
  "println()",
  "printf()",
  "ArrayList",
  "HashMap",
  "List",
  "Map",
  "Scanner",
  "System.out.println()",
  "Math.max()",
  "Math.abs()",
  "Integer.parseInt()",
  "String.valueOf()",
  "true",
  "false",
  "null",
  "new",
  "return",
  "if",
  "else",
  "while",
  "for",
  "break",
  "continue",
  "this",
  "extends",
  "implements",
  "super",
  "instanceof",
  "&&",
  "||",
  "!",
  "==",
  "!=",
  "<",
  ">",
];

/** Deterministic shuffle (mulberry32) so one key always gives the same token order. */
export function seededShuffle<T>(items: T[], seed: number): T[] {
  let t = seed >>> 0;
  const rand = () => {
    t += 0x6d2b79f5;
    let x = t;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A small hash of a string, used to derive a stable seed from the exercise id. */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * The options for one blank on a touch screen: every accepted answer of that blank
 * (so `double` and `int` are both there when the template allows either), plus 3-5
 * believable distractors, shuffled. Distractors come from the same step's vocabulary
 * when the caller knows some, and never duplicate an accepted answer. A whole-line
 * answer gets near-miss mutations of itself (same rule as LineCode's line slots).
 */
export function blankOptions(blank: { answer: string; accept?: string[] }, key: string, max = 6, extra: string[] = []): string[] {
  const answers = [...new Set((blank.accept?.length ? blank.accept : [blank.answer]).map((a) => a.trim()).filter(Boolean))];
  const clean = blank.answer.trim();
  if (answers.length === 0) return [];
  // Whole-line answers (and long ones) behave like LineCode's line slots: mutate the
  // real line instead of picking loose keywords that wouldn't fit next to it.
  if (clean.includes("\n") || clean.length > 24) return lineOptions("", clean, key).slice(0, max);
  const wanted = Math.max(3, Math.min(5, max - answers.length));
  const seedNum = hashString(key + "|" + clean);
  const distractors: string[] = [];
  for (const t of seededShuffle([...new Set([...extra, ...POOL, ...slotOptions(clean, "", key).filter((t) => t !== clean)])], seedNum)) {
    if (distractors.length >= wanted) break;
    if (!answers.includes(t) && !distractors.includes(t) && t.length <= 16) distractors.push(t);
  }
  return seededShuffle(answers.concat(distractors), hashString(key + "|order"));
}

/**
 * Tokenize a predict-the-output answer into tappable pieces: the words and numbers it
 * prints, one token per chunk. Punctuation keeps its place inside a chunk, spaces are part
 * of the token, and newlines stay their own token so the learner can build multi-line
 * output. A long tail collapses into one final token so the bank stays phone-sized.
 */
export function outputTokens(answer: string, max = 12): string[] {
  const text = String(answer);
  const chunks = text.split(/\s+/).filter(Boolean);
  const tokens: string[] = [];
  for (let i = 0; i < chunks.length; i++) {
    if (tokens.length >= max - 1) {
      tokens.push(chunks.slice(i).join(" "));
      return tokens;
    }
    const glue = i < chunks.length - 1 ? (text.includes(chunks[i] + "\n") ? "\n" : " ") : "";
    tokens.push(chunks[i] + glue);
  }
  return tokens;
}

/**
 * Wrong-but-believable pieces for a predict-the-output bank. They mirror what the real
 * answer is made of (same kind of token: numbers, words) so picking them produces
 * a plausible but failing answer, the same lesson a typed mistake teaches.
 */
const OUTPUT_DISTRACTORS = [
  "0",
  "1",
  "42",
  "-1",
  "true",
  "false",
  "null",
  "3.14",
  "\"\"",
  "[]",
  "{}",
  "Exception",
  "\n",
  " ",
  "done",
  "null\n",
];

/**
 * A predict-the-output bank: the answer's own tokens plus distractors of the same kinds,
 * shuffled. Distractors never equal an answer token, so every extra tile is a real
 * wrong option, and there are always some.
 */
export function outputBankTokens(answer: string, key: string, max = 12): string[] {
  const tokens = outputTokens(answer, max);
  const room = Math.max(3, 8 - tokens.length);
  const candidates = seededShuffle(OUTPUT_DISTRACTORS.filter((t) => !tokens.includes(t) && !tokens.includes(t.trim())), hashString(key + "d"));
  return seededShuffle([...tokens, ...candidates.slice(0, room)], hashString(key + "o"));
}

// ---------------------------------------------------------------------------
// LineCode support: tokenize a Java line into display tokens and build the
// tap-to-fill option row for one slot (right answer + believable distractors).
// ---------------------------------------------------------------------------

/** One display token of a line: the text, where it starts, and the leading gap before it. */
export type LineToken = { text: string; start: number; ws: string };

const OPERATORS = ["->", "=>", "==", "!=", "+=", "-=", "*=", "/=", "&&", "||", "<<", ">>", "<=", ">=", "++", "--", "+", "-", "<", ">", "&", "|", "%", "/", "^", "!", "=", "?", ":", ".", ",", ";", "*"];

const SYMBOLS = ["(", ")", "{", "}", "[", "]"];

/**
 * Tokenize one line of Java for the tap-to-fill view. Every token keeps the whitespace
 * that preceded it so the chips render with the original spacing and indentation. A
 * method call stays whole (`System.out.println(...)`, `scanner.nextLine()`), strings,
 * chars and comments are one token, punctuation splits per character, operators take
 * the longest match. If `key` is given the output is not shuffled, only deterministic
 * by construction: this is a lexer, order follows the source line.
 */
export function lineTokens(line: string, key = ""): LineToken[] {
  void key; // stable by construction; kept for call-site symmetry
  const tokens: LineToken[] = [];
  let i = 0;
  let ws = "";
  const push = (text: string) => {
    tokens.push({ text, start: i, ws });
    ws = "";
  };
  while (i < line.length) {
    const c = line[i];
    if (c === " " || c === "\t") {
      ws += c;
      i++;
      continue;
    }
    // line comment: rest of the line
    if (line.startsWith("//", i)) {
      push(line.slice(i));
      i = line.length;
      break;
    }
    // string literal: whole
    if (c === '"') {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\") j += 2;
        else if (line[j] === '"') {
          j++;
          break;
        } else j++;
      }
      push(line.slice(i, j));
      i = j;
      continue;
    }
    // char literal: whole
    if (c === "'") {
      let j = i + 1;
      while (j < line.length) {
        if (line[j] === "\\") j += 2;
        else if (line[j] === "'") {
          j++;
          break;
        } else j++;
      }
      push(line.slice(i, j));
      i = j;
      continue;
    }
    // identifier or keyword, optionally a method call kept whole
    if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < line.length && /[A-Za-z0-9_$]/.test(line[j])) j++;
      let text = line.slice(i, j);
      let k = j;
      while (k < line.length && (line[k] === " " || line[k] === "\t")) k++;
      if (line[k] === "(") {
        // method call: keep the balanced (...) with it
        let depth = 0;
        let m = k;
        while (m < line.length) {
          if (line[m] === "(") depth++;
          else if (line[m] === ")") {
            depth--;
            if (depth === 0) {
              m++;
              break;
            }
          } else if (line[m] === '"' || line[m] === "'") {
            // skip a nested string/char so a ; inside it cannot end the scan early
            const q = line[m];
            m++;
            while (m < line.length) {
              if (line[m] === "\\") m += 2;
              else if (line[m] === q) {
                m++;
                break;
              } else m++;
            }
            continue;
          }
          m++;
        }
        if (depth === 0) {
          // interior whitespace is part of the token
          text = line.slice(i, m);
          j = m;
        }
      }
      push(text);
      i = j;
      continue;
    }
    // number literal (including hex and doubles like 1.5e3)
    if (/[0-9]/.test(c)) {
      let j = i;
      while (j < line.length && /[0-9a-fA-FxX_.]/.test(line[j])) j++;
      push(line.slice(i, j));
      i = j;
      continue;
    }
    // longest operator match
    const op = OPERATORS.find((o) => line.startsWith(o, i));
    if (op) {
      push(op);
      i += op.length;
      continue;
    }
    if (SYMBOLS.includes(c)) {
      push(c);
      i++;
      continue;
    }
    push(c);
    i++;
  }
  return tokens;
}

const KEYWORD_DISTRACTORS = ["final", "static", "public", "private", "protected", "int", "double", "boolean", "char", "void", "class", "interface", "extends", "implements", "new", "return", "if", "else", "while", "for", "do", "switch", "case", "break", "continue", "this", "super"];

const COMMON_IDENTS = ["value", "result", "item", "count", "data", "name", "text", "num", "res", "tmp", "x", "n", "list", "map", "input", "output"];

const COMMON_METHODS = ["length()", "charAt()", "substring()", "indexOf()", "equals()", "equalsIgnoreCase()", "trim()", "toUpperCase()", "toLowerCase()", "isEmpty()", "contains()", "replace()", "split()", "compareTo()", "add()", "get()", "set()", "remove()", "size()", "nextInt()", "nextLine()", "nextDouble()", "hasNext()", "println()", "printf()", "toString()", "valueOf()", "getKey()", "getValue()", "append()", "stream()", "map()", "filter()", "sorted()", "collect()"];

const COMMON_SYMBOLS = ["(", ")", "{", "}", "[", "]", ";", ":", "?", ":", "&&", "||", "!", "==", "!=", "<", ">", "<=", ">=", "+", "-", "*", "/", "%", "=", ".", ","];

const IDENT_KEYWORDS = new Set(KEYWORD_DISTRACTORS);

function variantIdent(t: string): string[] {
  const out: string[] = [];
  if (t.includes("_") && /^[a-z][a-z0-9_]*$/.test(t)) out.push(t.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()));
  else if (/^[a-z][a-zA-Z0-9]*$/.test(t) && /[A-Z]/.test(t)) out.push(t.replace(/([A-Z])/g, "_$1").toLowerCase());
  if (/s$/.test(t) && t.length > 1) out.push(t.slice(0, -1));
  else out.push(t + "s");
  if (t.length > 2) out.push(t + "Value");
  return out;
}

/**
 * The options for one slot: the token that belongs there plus 2-4 believable wrong
 * ones. `solution` is always included (even when the slot currently holds a wrong pick,
 * so the learner can always recover) and never duplicated by a distractor. Same kind of
 * token as the answer, shuffled by `key` so a slot always shows the same row.
 */
export function slotOptions(token: string, line: string, key: string, solution?: string): string[] {
  void line; // reserved: lets callers pass per-line context
  const clean = token.trim();
  const seedNum = hashString(key + "|" + clean + (solution ?? ""));
  const wrong: string[] = [];
  const add = (c: string) => {
    if (c && c !== clean && c !== solution && !wrong.includes(c) && wrong.length < 4) wrong.push(c);
  };
  if (/\(\s*\)$/.test(clean)) {
    // method call: same-shaped methods
    for (const m of seededShuffle(COMMON_METHODS, seedNum)) add(m);
  } else if (/^-?\d/.test(clean)) {
    // number: off-by-ones and neighbors
    const n = parseInt(clean, 10);
    if (!Number.isNaN(n)) {
      add(String(n + 1));
      add(String(n - 1));
      add(String(n * 2));
      add(String(Math.max(0, n - 2)));
    } else {
      add("0");
      add("1");
      add("42");
    }
  } else if (SYMBOLS.includes(clean) || COMMON_SYMBOLS.includes(clean)) {
    for (const s of seededShuffle(COMMON_SYMBOLS, seedNum)) add(s);
  } else if (IDENT_KEYWORDS.has(clean)) {
    for (const k of seededShuffle(KEYWORD_DISTRACTORS, seedNum)) add(k);
  } else {
    // identifier: near-misses, then common Java names
    for (const v of seededShuffle(variantIdent(clean), seedNum)) add(v);
    for (const v of seededShuffle(COMMON_IDENTS, seedNum)) add(v);
  }
  return seededShuffle([...new Set([clean, ...(solution && solution !== clean ? [solution] : []), ...wrong])], seedNum);
}

/** Method names a learner could plausibly mix up inside a call. */
const CALL_DISTRACTORS = ["System.out.print()", "System.out.println()", "System.out.printf()", "System.err.println()", "String.format()", "Integer.parseInt()", "Integer.valueOf()", "Double.parseDouble()", "Math.max()", "Math.min()", "Math.abs()", "equals()", "compareTo()", "charAt()", "substring()", "indexOf()", "length()", "nextInt()", "nextLine()", "nextDouble()", "hasNext()", "add()", "get()", "set()", "size()", "remove()", "contains()", "isEmpty()", "toString()", "append()", "stream()", "collect()", "toList()", "map()", "filter()", "sorted()"];

/** Return types a learner could plausibly pick instead of the right one. */
const TYPE_DISTRACTORS = ["int", "double", "boolean", "char", "long", "String", "List", "ArrayList", "Map", "HashMap", "void", "Object"];

/**
 * Mutations of a whole Java line, used as wrong options next to the real solution line
 * for whole-line slots: swap a leading keyword, flip an operator, tweak a number or a
 * string, swap the call name, change the return type. Both the learner's line and the
 * solution line are mutation sources (the seed line is often empty or a TODO comment),
 * each mutation touches one thing, and options keep the line's indentation because the
 * diff pairs lines by exact text. The solution is always included and never mutated.
 */
export function lineOptions(cur: string, solution: string, key: string): string[] {
  const indent = (cur.match(/^\s*/)?.[0] ?? "") || (solution.match(/^\s*/)?.[0] ?? "");
  const out: string[] = [];
  const add = (c: string) => {
    if (c && c !== cur && c !== solution && !out.includes(c)) out.push(c);
  };
  const seed = hashString(key + "|" + cur + "|" + solution);
  const mut = (text: string) => indent + text;
  const sources = [...new Set([cur.trim(), solution.trim()])].filter(Boolean);
  if (sources.length === 0) return [solution];
  for (const base of sources) {
    if (out.length >= 4) break;
    // leading keyword swap
    const first = base.split(/\s+/)[0];
    if (/^[a-z][a-z0-9_]*$/.test(first)) {
      for (const k of seededShuffle(KEYWORD_DISTRACTORS.filter((k) => k !== first), seed)) {
        add(mut(base.replace(first, k)));
        if (out.length >= 2) break;
      }
    }
    if (out.length >= 4) break;
    // operator flip
    const flips: Record<string, string> = { "<=": ">=", ">=": "<=", "==": "!=", "!=": "==", "&&": "||", "||": "&&", "<": ">", ">": "<", "+": "-", "-": "+", "++": "--", "--": "++" };
    for (const [a, b] of Object.entries(flips)) {
      if (base.includes(a)) {
        add(mut(base.split(a).join(b)));
        break;
      }
    }
    if (out.length >= 4) break;
    // number tweak: first integer literal off by one
    const num = base.match(/\b\d+\b/);
    if (num) {
      const n = parseInt(num[0], 10);
      add(mut(base.replace(num[0], String(n + 1))));
      add(mut(base.replace(num[0], String(Math.max(0, n - 1)))));
    }
    if (out.length >= 4) break;
    // call-name swap inside the first call token
    const call = base.match(/\b([A-Za-z_$][\w$.]*)(\s*)\(/);
    if (call) {
      const whole = call[1];
      const pool = CALL_DISTRACTORS.map((c) => c.replace(/\(\)$/, "")).filter((name) => name !== whole && name.includes("."));
      for (const c of seededShuffle(pool, seed)) {
        add(mut(base.replace(new RegExp("\\b" + whole.replace(/[.$]/g, "\\$&") + "(\\s*)\\("), c + "$1(")));
        if (out.length >= 4) break;
      }
    }
    if (out.length >= 4) break;
    // string-literal tweak: nudge the first quoted text
    const str = base.match(/"[^"]*"/);
    if (str) {
      const inner = str[0].slice(1, -1);
      if (inner) add(mut(base.replace(str[0], `"${inner.slice(0, Math.max(0, inner.length - 1))}"`)));
      else add(mut(base.replace(str[0], '"..."')));
    }
    if (out.length >= 4) break;
    // return-type swap
    const ret = base.match(/->\s*([A-Za-z_$][\w$]*(?:<[^>]*>)?)/);
    if (ret) {
      const type = ret[1];
      for (const t of seededShuffle(TYPE_DISTRACTORS.filter((t) => t !== type), seed)) {
        add(mut(base.replace(ret[0], "-> " + t)));
        break;
      }
    }
    if (out.length >= 4) break;
    // identifier rename: a same-shaped near-miss of the first plain identifier
    const idm = base.match(/\b([a-z][a-z0-9_]{2,})\b/);
    if (idm) {
      const id = idm[1];
      const toks = lineTokens(base, key);
      const target = toks.find((t) => t.text === id);
      if (target) {
        const idx = toks.indexOf(target);
        const renamed = toks.map((t, i) => (i === idx ? variantIdent(id)[0] ?? id + "s" : t.text)).join("");
        add(mut(renamed));
      }
    }
  }
  return [...new Set([solution, ...out.slice(0, 4)])];
}