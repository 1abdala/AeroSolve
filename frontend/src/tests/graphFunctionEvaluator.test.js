import { describe, it, expect } from 'vitest'
import { compileExpression, evaluateFunctionAt } from '../services/graphFunctionEvaluator.js'

describe('compileExpression', () => {
  it('returns null for empty string', () => {
    expect(compileExpression('')).toBeNull()
    expect(compileExpression('   ')).toBeNull()
  })

  it('returns null for non-string input', () => {
    expect(compileExpression(null)).toBeNull()
    expect(compileExpression(undefined)).toBeNull()
    expect(compileExpression(42)).toBeNull()
  })

  it('returns null for unknown characters', () => {
    expect(compileExpression('x + y')).toBeNull()
    expect(compileExpression('sin(x)')).toBeNull()
    expect(compileExpression('x^2')).toBeNull()
  })

  it('returns a function for valid expressions', () => {
    expect(typeof compileExpression('x')).toBe('function')
    expect(typeof compileExpression('2*x+1')).toBe('function')
    expect(typeof compileExpression('42')).toBe('function')
  })

  it('evaluates numeric literals (no variable)', () => {
    const fn = compileExpression('7')
    expect(fn(0)).toBe(7)
    expect(fn(99)).toBe(7)
  })

  it('evaluates simple variable substitution', () => {
    const fn = compileExpression('x')
    expect(fn(0)).toBe(0)
    expect(fn(3)).toBe(3)
    expect(fn(-5)).toBe(-5)
  })

  it('evaluates linear function 2*x+1', () => {
    const fn = compileExpression('2*x+1')
    expect(fn(0)).toBe(1)
    expect(fn(1)).toBe(3)
    expect(fn(-1)).toBe(-1)
  })

  it('evaluates quadratic x*x', () => {
    const fn = compileExpression('x*x')
    expect(fn(0)).toBe(0)
    expect(fn(3)).toBe(9)
    expect(fn(-4)).toBe(16)
  })

  it('handles operator precedence (* before +)', () => {
    const fn = compileExpression('2+3*x')
    expect(fn(0)).toBe(2)
    expect(fn(1)).toBe(5)
    expect(fn(2)).toBe(8)
  })

  it('handles parentheses', () => {
    const fn = compileExpression('(2+3)*x')
    expect(fn(2)).toBe(10)
    expect(fn(0)).toBe(0)
  })

  it('handles unary minus on literal', () => {
    const fn = compileExpression('-3')
    expect(fn(0)).toBe(-3)
  })

  it('handles unary minus on variable', () => {
    const fn = compileExpression('-x')
    expect(fn(5)).toBe(-5)
    expect(fn(-2)).toBe(2)
  })

  it('handles unary minus in expression', () => {
    const fn = compileExpression('-(x+1)')
    expect(fn(2)).toBe(-3)
  })

  it('handles division', () => {
    const fn = compileExpression('1/x')
    expect(fn(2)).toBeCloseTo(0.5)
    expect(fn(4)).toBeCloseTo(0.25)
  })

  it('returns null for division by zero', () => {
    const fn = compileExpression('1/x')
    expect(fn(0)).toBeNull()
  })

  it('returns null for division by zero in complex expression', () => {
    const fn = compileExpression('x/(x-2)')
    expect(fn(2)).toBeNull()
    expect(fn(3)).toBeCloseTo(3)
  })

  it('returns null for non-finite result (Infinity)', () => {
    const fn = compileExpression('1/0')
    expect(fn(0)).toBeNull()
  })

  it('handles float literals', () => {
    const fn = compileExpression('1.5*x')
    expect(fn(2)).toBeCloseTo(3)
    expect(fn(0)).toBe(0)
  })

  it('handles uppercase X as variable', () => {
    const fn = compileExpression('X*X')
    expect(fn(3)).toBe(9)
  })

  it('returns null for mismatched parentheses', () => {
    expect(compileExpression('(x+1')).toBeNull()
    expect(compileExpression('x+1)')).toBeNull()
  })

  it('returns null for trailing operator', () => {
    expect(compileExpression('x+')).toBeNull()
    expect(compileExpression('x*')).toBeNull()
  })

  it('handles whitespace in expression', () => {
    const fn = compileExpression('x + 1')
    expect(fn(2)).toBe(3)
  })

  it('compiled function is reusable', () => {
    const fn = compileExpression('x*x - x')
    expect(fn(0)).toBe(0)
    expect(fn(2)).toBe(2)
    expect(fn(3)).toBe(6)
    expect(fn(-1)).toBe(2)
  })
})

describe('evaluateFunctionAt', () => {
  it('evaluates at given x', () => {
    expect(evaluateFunctionAt('x+1', 4)).toBe(5)
  })

  it('returns null for invalid expression', () => {
    expect(evaluateFunctionAt('', 0)).toBeNull()
    expect(evaluateFunctionAt('sin(x)', 0)).toBeNull()
  })

  it('returns null for division by zero', () => {
    expect(evaluateFunctionAt('1/x', 0)).toBeNull()
  })

  it('handles negative x values', () => {
    expect(evaluateFunctionAt('x*x', -3)).toBe(9)
  })
})
