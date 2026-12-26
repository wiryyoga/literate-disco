'use strict';

const { EFFORTS } = require('./reasoning');
const DEFAULT_MULTIPLIERS = Object.freeze({ none: 1, minimal: 1, low: 1, medium: 1, high: 1.5, xhigh: 2 });

// Read old records without changing prices, plan restrictions or key permissions.
// New models have a numeric price; no class is assigned on create or import.
const WEIGHT_MAX = 10000;
const restricted = m => !!m.ultra || m.modelTier === 'ultra';
function weightOf(m) {
  if (m.zeroWeight === true || (!m.ultra && m.modelTier === 'free')) return 0;
  const fallback = m.modelTier && restricted(m) ? 5 : m.modelTier === 'advanced' ? 2 : 1;
  return Math.min(WEIGHT_MAX, Math.max(0.1, Math.round((Number(m.weight)||fallback)*10)/10));
}
function pricing(input, current = {}) {
  if ('modelTier' in input || 'ultra' in input) return null;
  const weight = 'weight' in input ? input.weight : weightOf(current);
  if (!Number.isFinite(weight) || weight < 0 || weight > WEIGHT_MAX || !Number.isInteger(weight*10)) return null;
  return { weight, zeroWeight:weight===0 };
}
function basePrice(m) {
  if (!m.ultra && m.modelTier === 'free') return 0;
  return Number.isSafeInteger(m.messageCost) && (m.messageCost>0 || (m.messageCost===0 && m.zeroPrice===true)) ? m.messageCost : Math.ceil(weightOf(m));
}
// Only migrate a record after a successful administrative price update.
function applyPrice(model, price) {
  const oldWeekly=basePrice(model), keep=restricted(model);
  Object.assign(model,price);
  if (keep) model.ultra=true;
  if (model.modelTier==='free' && !('messageCost' in price) && oldWeekly===0) {
    delete model.messageCost;delete model.zeroPrice;
  }
  delete model.modelTier;
}

// Десятичный множитель из панели: 100 × 1.1 = 110, не 111 из-за погрешности float.
function scaled(price, factor) {
  if (Number.isInteger(factor)) return Math.max(1, price * factor);
  const [digits, exponent = 0] = String(factor).split('e');
  const [whole, fraction = ''] = digits.split('.');
  const scale = 10n ** BigInt(fraction.length - Number(exponent));
  return Math.max(1, Number((BigInt(price) * BigInt(whole + fraction) + scale - 1n) / scale));
}

function messageCost(model, effort) {
  const base = basePrice(model);
  if (!base || model.think !== 'effort' || model.effortMultipliers === false || !EFFORTS.includes(effort)) return base;
  return scaled(base, model.effortMultipliers?.[effort] ?? DEFAULT_MULTIPLIERS[effort]);
}

function publicPricing(model) {
  return { messageCost: basePrice(model), messageCosts: Object.fromEntries(EFFORTS.map(e => [e, messageCost(model, e)])) };
}

function adminPricing(model) {
  return { messageCost: basePrice(model), effortMultipliers: model.effortMultipliers === false
    ? false : { ...DEFAULT_MULTIPLIERS, ...model.effortMultipliers } };
}

function weeklyPricing(input, current = {}) {
  const legacy = pricing(input, current);
  if (!legacy) return null;
  const result = adminPricing({...current,...legacy});
  if ('messageCost' in input) {
    if (!Number.isSafeInteger(input.messageCost) || input.messageCost<0) return null;
    result.messageCost=input.messageCost;
  }
  result.zeroPrice=result.messageCost===0;
  if ('effortMultipliers' in input) {
    const factors = input.effortMultipliers;
    if (factors === false) result.effortMultipliers = false;
    else {
      if (!factors || typeof factors !== 'object' || Array.isArray(factors) ||
          Object.entries(factors).some(([k, n]) => !EFFORTS.includes(k) || !Number.isFinite(n) || n < 0)) return null;
      result.effortMultipliers = { ...DEFAULT_MULTIPLIERS, ...result.effortMultipliers, ...factors };
    }
  }
  if (result.effortMultipliers && Object.values(result.effortMultipliers).some(n => !Number.isSafeInteger(scaled(result.messageCost, n)))) return null;
  return { ...legacy, ...result };
}

module.exports = { restricted, applyPrice, weightOf, pricing, WEIGHT_MAX, messageCost, publicPricing, adminPricing, weeklyPricing };
