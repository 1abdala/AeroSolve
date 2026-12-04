/**
 * Gesture Graph Builder — GB1: Pure Line Construction Engine
 *
 * Builds straight lines from two placed points with exact arithmetic:
 *   m = (y2 − y1) / (x2 − x1),  c = y1 − m·x1,  y = m·x + c
 * Vertical lines (x1 = x2) are a distinct construction kind, x = c, and are
 * never expressed as a function of x.
 *
 * Coordinates are converted to exact fractions (BigInt numerator/denominator)
 * from their decimal representation, so snapped values such as 0.5 or 0.1
 * produce exact slopes and intercepts (e.g. 1/3 instead of 0.333…).
 *
 * No React, DOM, MediaPipe or gesture knowledge. No dependencies.
 */

export const CONSTRUCTION_KINDS = Object.freeze({
  FUNCTION: 'function', // y = m·x + c (includes horizontal lines, m = 0)
  VERTICAL: 'vertical', // x = c
});

export const CONSTRUCTION_ERRORS = Object.freeze({
  INVALID_POINT: 'INVALID_POINT',
  IDENTICAL_POINTS: 'IDENTICAL_POINTS',
});

/**
 * Snap policy (tunable after webcam testing):
 *   mode 'adaptive': snap step = major grid step / divisor
 *   mode 'fixed':    snap step = fixedStep
 *   mode 'none':     no snapping
 */
export const DEFAULT_SNAP_POLICY = Object.freeze({
  mode: 'adaptive',
  divisor: 2,
  fixedStep: 0.5,
});

const MAX_DECIMALS = 12; // precision used when converting a number to an exact fraction
const MAX_ABS_COORDINATE = 1e12;
const DISPLAY_MAX_DECIMALS = 3; // terminating decimals up to this length are shown as decimals
const EXPRESSION_MAX_DECIMALS = 6;

// ---------------------------------------------------------------------------
// Number helpers
// ---------------------------------------------------------------------------

/**
 * Number of decimal places in a finite number's shortest representation
 * (handles exponent notation such as 1e-7). Capped at MAX_DECIMALS.
 */
function decimalPlaces(value) {
  if (!Number.isFinite(value)) return 0;
  const str = String(Math.abs(value)).toLowerCase();
  let decimals = 0;
  const [mantissa, exponentPart] = str.split('e');
  const dot = mantissa.indexOf('.');
  if (dot >= 0) decimals = mantissa.length - dot - 1;
  if (exponentPart !== undefined) decimals -= Number(exponentPart);
  return Math.min(MAX_DECIMALS, Math.max(0, decimals));
}

function stripNegativeZero(value) {
  return Object.is(value, -0) ? 0 : value;
}

/**
 * Format a coordinate without floating-point noise: "2", "-0.5", "0.1".
 */
export function formatCoordinate(value) {
  if (!Number.isFinite(value)) return String(value);
  return String(stripNegativeZero(Number(value.toFixed(10))));
}

export function formatPoint(point) {
  if (!point) return '';
  return `(${formatCoordinate(point.x)}, ${formatCoordinate(point.y)})`;
}

// ---------------------------------------------------------------------------
// Snapping
// ---------------------------------------------------------------------------

/**
 * Snap step for a policy given the current major grid step.
 * Returns 0 for "no snapping" or invalid input.
 */
export function resolveSnapStep(majorStep, policy = DEFAULT_SNAP_POLICY) {
  const p = { ...DEFAULT_SNAP_POLICY, ...(policy && typeof policy === 'object' ? policy : {}) };
  if (p.mode === 'none') return 0;
  if (p.mode === 'fixed') return Number.isFinite(p.fixedStep) && p.fixedStep > 0 ? p.fixedStep : 0;
  if (!(majorStep > 0) || !Number.isFinite(majorStep)) return 0;
  const divisor = Number.isFinite(p.divisor) && p.divisor > 0 ? p.divisor : DEFAULT_SNAP_POLICY.divisor;
  const raw = majorStep / divisor;
  return Number(raw.toPrecision(12));
}

// Tie tolerance in units of the last place of the step ratio |value| / step.
// Dividing two doubles can be off by a few ULPs (0.15 / 0.1 = 1.4999999999999998),
// so a ratio within TIE_TOLERANCE_ULPS ULPs of an exact half counts as a tie.
const TIE_TOLERANCE_ULPS = 8;

/**
 * Snap a value to the nearest multiple of `step`, removing float noise.
 *
 * Rounding rule: round to nearest; exact halfway values round AWAY FROM ZERO,
 * symmetrically (0.25 -> 0.5 and -0.25 -> -0.5 with step 0.5). A value counts
 * as halfway when |value| / step is within a few ULPs of k + 0.5, so decimal
 * ties that are inexact in binary (0.15, 0.35 with step 0.1) behave like exact
 * ones, while values even slightly off the tie round normally.
 * The result is never -0. A non-positive or invalid step leaves the value
 * unchanged.
 */
export function snapValue(value, step) {
  if (!Number.isFinite(value)) return value;
  if (!(step > 0) || !Number.isFinite(step)) return value;
  const decimals = decimalPlaces(step);
  const ratio = Math.abs(value) / step;
  const whole = Math.floor(ratio);
  const tolerance = TIE_TOLERANCE_ULPS * Number.EPSILON * Math.max(1, ratio);
  const multiples = Math.abs(ratio - whole - 0.5) <= tolerance ? whole + 1 : Math.round(ratio);
  const snapped = Math.sign(value) * multiples * step;
  return stripNegativeZero(Number(snapped.toFixed(decimals)));
}

export function snapPoint(point, step) {
  return { x: snapValue(point.x, step), y: snapValue(point.y, step) };
}

// ---------------------------------------------------------------------------
// Exact fractions (BigInt)
// ---------------------------------------------------------------------------

function bigAbs(n) {
  return n < 0n ? -n : n;
}

function gcd(a, b) {
  let x = bigAbs(a);
  let y = bigAbs(b);
  while (y !== 0n) {
    [x, y] = [y, x % y];
  }
  return x;
}

/**
 * Reduced fraction with a positive denominator.
 */
export function makeFraction(numerator, denominator = 1n) {
  let n = BigInt(numerator);
  let d = BigInt(denominator);
  if (d === 0n) throw new RangeError('Fraction denominator must not be zero');
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = gcd(n, d);
  return g > 1n ? { n: n / g, d: d / g } : { n, d };
}

/**
 * Exact fraction from a finite number using its decimal representation
 * (rounded to MAX_DECIMALS places), e.g. 0.1 -> 1/10, -2.5 -> -5/2.
 */
export function fractionFromNumber(value) {
  if (!Number.isFinite(value) || Math.abs(value) > MAX_ABS_COORDINATE) {
    throw new RangeError('Value must be a finite number within range');
  }
  const decimals = decimalPlaces(Number(value.toFixed(MAX_DECIMALS)));
  const scaled = value.toFixed(decimals).replace('.', '');
  return makeFraction(BigInt(scaled), 10n ** BigInt(decimals));
}

export function fractionSub(a, b) {
  return makeFraction(a.n * b.d - b.n * a.d, a.d * b.d);
}

export function fractionMul(a, b) {
  return makeFraction(a.n * b.n, a.d * b.d);
}

export function fractionDiv(a, b) {
  if (b.n === 0n) throw new RangeError('Division by zero fraction');
  return makeFraction(a.n * b.d, a.d * b.n);
}

export function fractionEquals(a, b) {
  return a.n === b.n && a.d === b.d;
}

export function fractionToNumber(f) {
  return Number(f.n) / Number(f.d);
}

export function isZeroFraction(f) {
  return f.n === 0n;
}

/**
 * Decimal places needed to write the fraction exactly, or null when its
 * decimal expansion does not terminate (denominator has factors other than 2, 5).
 */
function terminatingDecimals(f) {
  let d = f.d;
  let twos = 0;
  let fives = 0;
  while (d % 2n === 0n) {
    d /= 2n;
    twos += 1;
  }
  while (d % 5n === 0n) {
    d /= 5n;
    fives += 1;
  }
  return d === 1n ? Math.max(twos, fives) : null;
}

function exactDecimalString(f, decimals) {
  const negative = f.n < 0n;
  const scaled = (bigAbs(f.n) * 10n ** BigInt(decimals)) / f.d; // exact: f terminates within `decimals`
  let digits = scaled.toString();
  if (decimals > 0) {
    digits = digits.padStart(decimals + 1, '0');
    digits = `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
  }
  return negative ? `-${digits}` : digits;
}

/**
 * Format a fraction for display: integer, short terminating decimal, or "n/d".
 * @param {{n: bigint, d: bigint}} f
 * @param {number} [maxDecimals=3]
 */
export function formatFraction(f, maxDecimals = DISPLAY_MAX_DECIMALS) {
  if (f.d === 1n) return f.n.toString();
  const decimals = terminatingDecimals(f);
  if (decimals !== null && decimals <= maxDecimals) return exactDecimalString(f, decimals);
  return `${f.n.toString()}/${f.d.toString()}`;
}

function absFraction(f) {
  return { n: bigAbs(f.n), d: f.d };
}

function isSimpleNumber(f, maxDecimals) {
  if (f.d === 1n) return true;
  const decimals = terminatingDecimals(f);
  return decimals !== null && decimals <= maxDecimals;
}

// ---------------------------------------------------------------------------
// Equation formatting
// ---------------------------------------------------------------------------

/**
 * Display equation for y = m·x + c, e.g. "y = 2x - 3", "y = -(1/3)x + 5/3",
 * "y = -x", "y = 4".
 */
export function formatSlopeInterceptEquation(m, c) {
  const terms = [];
  if (!isZeroFraction(m)) {
    const absM = absFraction(m);
    let coefficient;
    if (absM.n === 1n && absM.d === 1n) coefficient = '';
    else if (isSimpleNumber(absM, DISPLAY_MAX_DECIMALS)) coefficient = formatFraction(absM);
    else coefficient = `(${formatFraction(absM)})`;
    terms.push(`${m.n < 0n ? '-' : ''}${coefficient}x`);
  }
  if (!isZeroFraction(c) || terms.length === 0) {
    const absC = formatFraction(absFraction(c));
    if (terms.length === 0) terms.push(`${c.n < 0n ? '-' : ''}${absC}`);
    else terms.push(`${c.n < 0n ? '-' : '+'} ${absC}`);
  }
  return `y = ${terms.join(' ')}`;
}

export function formatVerticalEquation(xValue) {
  return `x = ${formatFraction(xValue)}`;
}

function expressionNumber(f) {
  // Terminating decimals are written as decimals; others as a division.
  return formatFraction(f, EXPRESSION_MAX_DECIMALS);
}

/**
 * Expression string for the existing graph evaluator (x, numbers, + - * / and
 * parentheses only), e.g. "2*x - 3", "(1/3)*x + 5/3", "-x", "4".
 */
export function toGraphExpression(m, c) {
  const terms = [];
  if (!isZeroFraction(m)) {
    const absM = absFraction(m);
    let coefficient;
    if (absM.n === 1n && absM.d === 1n) coefficient = 'x';
    else if (isSimpleNumber(absM, EXPRESSION_MAX_DECIMALS)) coefficient = `${expressionNumber(absM)}*x`;
    else coefficient = `(${expressionNumber(absM)})*x`;
    terms.push(`${m.n < 0n ? '-' : ''}${coefficient}`);
  }
  if (!isZeroFraction(c) || terms.length === 0) {
    const absC = expressionNumber(absFraction(c));
    if (terms.length === 0) terms.push(`${c.n < 0n ? '-' : ''}${absC}`);
    else terms.push(`${c.n < 0n ? '-' : '+'} ${absC}`);
  }
  return terms.join(' ');
}

// ---------------------------------------------------------------------------
// Line construction
// ---------------------------------------------------------------------------

function isValidPoint(p) {
  return (
    Boolean(p) &&
    typeof p === 'object' &&
    Number.isFinite(p.x) &&
    Number.isFinite(p.y) &&
    Math.abs(p.x) <= MAX_ABS_COORDINATE &&
    Math.abs(p.y) <= MAX_ABS_COORDINATE
  );
}

function failure(error, message) {
  return { ok: false, error, message };
}

/**
 * Construct the line through two points.
 *
 * @param {{x:number, y:number}} p1
 * @param {{x:number, y:number}} p2
 * @param {{ snapStep?: number }} [options] - snap both points to this step first
 * @returns {
 *   { ok: false, error: string, message: string } |
 *   {
 *     ok: true,
 *     kind: 'function' | 'vertical',
 *     p1: {x:number,y:number}, p2: {x:number,y:number},   // as used (snapped)
 *     slope: {n:bigint,d:bigint} | null,
 *     intercept: {n:bigint,d:bigint} | null,              // y-intercept c (function lines)
 *     xIntercept: {n:bigint,d:bigint} | null,             // x = c (vertical lines)
 *     slopeValue: number | null,
 *     interceptValue: number | null,
 *     xValue: number | null,
 *     isHorizontal: boolean,
 *     equation: string,
 *     expression: string | null,                          // null for vertical lines
 *     plottable: boolean
 *   }
 * }
 */
export function constructLineFromPoints(p1, p2, options = {}) {
  if (!isValidPoint(p1) || !isValidPoint(p2)) {
    return failure(CONSTRUCTION_ERRORS.INVALID_POINT, 'Both points need finite x and y coordinates.');
  }
  const step = options && Number.isFinite(options.snapStep) && options.snapStep > 0 ? options.snapStep : 0;
  const a = step ? snapPoint(p1, step) : { x: stripNegativeZero(p1.x), y: stripNegativeZero(p1.y) };
  const b = step ? snapPoint(p2, step) : { x: stripNegativeZero(p2.x), y: stripNegativeZero(p2.y) };

  const x1 = fractionFromNumber(a.x);
  const y1 = fractionFromNumber(a.y);
  const x2 = fractionFromNumber(b.x);
  const y2 = fractionFromNumber(b.y);

  if (fractionEquals(x1, x2) && fractionEquals(y1, y2)) {
    return failure(
      CONSTRUCTION_ERRORS.IDENTICAL_POINTS,
      'The two points are the same, so they do not define a unique line. Place the second point somewhere else.'
    );
  }

  if (fractionEquals(x1, x2)) {
    return {
      ok: true,
      kind: CONSTRUCTION_KINDS.VERTICAL,
      p1: a,
      p2: b,
      slope: null,
      intercept: null,
      xIntercept: x1,
      slopeValue: null,
      interceptValue: null,
      xValue: fractionToNumber(x1),
      isHorizontal: false,
      equation: formatVerticalEquation(x1),
      expression: null,
      plottable: false,
    };
  }

  const m = fractionDiv(fractionSub(y2, y1), fractionSub(x2, x1));
  const c = fractionSub(y1, fractionMul(m, x1));

  return {
    ok: true,
    kind: CONSTRUCTION_KINDS.FUNCTION,
    p1: a,
    p2: b,
    slope: m,
    intercept: c,
    xIntercept: null,
    slopeValue: fractionToNumber(m),
    interceptValue: fractionToNumber(c),
    xValue: null,
    isHorizontal: isZeroFraction(m),
    equation: formatSlopeInterceptEquation(m, c),
    expression: toGraphExpression(m, c),
    plottable: true,
  };
}

/**
 * True when a constructed line passes through `point` (within `epsilon`).
 */
export function lineContainsPoint(line, point, epsilon = 1e-9) {
  if (!line || !line.ok || !isValidPoint(point)) return false;
  if (line.kind === CONSTRUCTION_KINDS.VERTICAL) return Math.abs(point.x - line.xValue) <= epsilon;
  return Math.abs(line.slopeValue * point.x + line.interceptValue - point.y) <= epsilon;
}
