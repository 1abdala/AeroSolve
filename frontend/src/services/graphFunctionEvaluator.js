const TT = { NUM: 'NUM', VAR: 'VAR', PLUS: 'PLUS', MINUS: 'MINUS', STAR: 'STAR', SLASH: 'SLASH', LPAREN: 'LPAREN', RPAREN: 'RPAREN', EOF: 'EOF' }
const SYNTAX_ERR = Symbol()

function tokenize(src) {
  const tokens = []
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (ch === ' ' || ch === '\t' || ch === '\n') { i++; continue }
    if (ch === '+') { tokens.push({ type: TT.PLUS }); i++; continue }
    if (ch === '-') { tokens.push({ type: TT.MINUS }); i++; continue }
    if (ch === '*') { tokens.push({ type: TT.STAR }); i++; continue }
    if (ch === '/') { tokens.push({ type: TT.SLASH }); i++; continue }
    if (ch === '(') { tokens.push({ type: TT.LPAREN }); i++; continue }
    if (ch === ')') { tokens.push({ type: TT.RPAREN }); i++; continue }
    if (ch === 'x' || ch === 'X') { tokens.push({ type: TT.VAR }); i++; continue }
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let start = i
      while (i < src.length && ((src[i] >= '0' && src[i] <= '9') || src[i] === '.')) i++
      const val = parseFloat(src.slice(start, i))
      if (!isFinite(val)) return null
      tokens.push({ type: TT.NUM, value: val })
      continue
    }
    return null
  }
  tokens.push({ type: TT.EOF })
  return tokens
}

function makeParser(tokens) {
  let pos = 0
  let xValue = 0

  function peek() { return tokens[pos] }
  function consume() { return tokens[pos++] }

  function parseExpr() {
    let left = parseTerm()
    if (left === SYNTAX_ERR) return SYNTAX_ERR
    while (peek().type === TT.PLUS || peek().type === TT.MINUS) {
      const op = consume().type
      const right = parseTerm()
      if (right === SYNTAX_ERR) return SYNTAX_ERR
      if (left === null || right === null) { left = null; continue }
      left = op === TT.PLUS ? left + right : left - right
    }
    return left
  }

  function parseTerm() {
    let left = parseUnary()
    if (left === SYNTAX_ERR) return SYNTAX_ERR
    while (peek().type === TT.STAR || peek().type === TT.SLASH) {
      const op = consume().type
      const right = parseUnary()
      if (right === SYNTAX_ERR) return SYNTAX_ERR
      if (left === null || right === null) { left = null; continue }
      if (op === TT.SLASH) {
        if (right === 0) { left = null; continue }
        left = left / right
      } else {
        left = left * right
      }
    }
    return left
  }

  function parseUnary() {
    if (peek().type === TT.MINUS) {
      consume()
      const val = parseUnary()
      if (val === SYNTAX_ERR) return SYNTAX_ERR
      return val === null ? null : -val
    }
    if (peek().type === TT.PLUS) {
      consume()
      return parseUnary()
    }
    return parsePrimary()
  }

  function parsePrimary() {
    const tok = peek()
    if (tok.type === TT.NUM) { consume(); return tok.value }
    if (tok.type === TT.VAR) { consume(); return xValue }
    if (tok.type === TT.LPAREN) {
      consume()
      const val = parseExpr()
      if (val === SYNTAX_ERR) return SYNTAX_ERR
      if (peek().type !== TT.RPAREN) return SYNTAX_ERR
      consume()
      return val
    }
    return SYNTAX_ERR
  }

  return {
    evaluate(x) {
      pos = 0
      xValue = x
      const result = parseExpr()
      if (result === SYNTAX_ERR) return SYNTAX_ERR
      if (peek().type !== TT.EOF) return SYNTAX_ERR
      return result
    }
  }
}

export function compileExpression(expression) {
  if (typeof expression !== 'string') return null
  const trimmed = expression.trim()
  if (trimmed.length === 0) return null
  const tokens = tokenize(trimmed)
  if (tokens === null) return null
  const parser = makeParser(tokens)
  if (parser.evaluate(1) === SYNTAX_ERR) return null
  return (x) => {
    const result = parser.evaluate(x)
    if (result === SYNTAX_ERR || result === null) return null
    if (!isFinite(result)) return null
    return result
  }
}

export function evaluateFunctionAt(expression, x) {
  const fn = compileExpression(expression)
  if (fn === null) return null
  return fn(x)
}

// G2-C: classify an expression for the graph UI ('empty' | 'invalid' | 'valid')
export function analyzeGraphExpression(expression) {
  if (typeof expression !== 'string' || expression.trim() === '') {
    return { status: 'empty', fn: null }
  }
  const fn = compileExpression(expression)
  return fn ? { status: 'valid', fn } : { status: 'invalid', fn: null }
}
