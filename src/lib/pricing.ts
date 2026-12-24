/**
 * Pure integer-cent pricing, Early Bird quota splitting, confirmed AUD Event platform fee
 * calculation, and discount distribution helpers shared across UI previews and MockBackend.
 *
 * Confirmed AUD Event platform fees (no percentage fee, no card surcharge):
 *   - $0.00 tickets:                   $0.00 (0 cents)
 *   - Paid tickets $0.01 to $5.00:     $0.15 per ticket (15 cents)
 *   - Paid tickets above $5.00:        $0.50 per ticket (50 cents)
 * Stripe processing fees are charged directly to the Host's connected account.
 */
import type {
  DiscountCode,
  EventPlatformFeeRule,
  EventTicketType,
  PricingTierSnapshot,
} from './backend/types';

export const STRIPE_FEE_DISCLOSURE =
  "Stripe processing fees are charged directly to the Host's connected account. Joinio adds no percentage fee or separate card surcharge.";

export interface TicketSplitLine {
  pricingTier: PricingTierSnapshot;
  quantity: number;
  unitPriceCents: number;
  lineGrossCents: number;
}

export function isEarlyBirdActive(tier: EventTicketType, nowMs: number): boolean {
  if (tier.earlyBirdPriceCents === null) return false;
  if (tier.earlyBirdStartsAt && Date.parse(tier.earlyBirdStartsAt) > nowMs) return false;
  if (tier.earlyBirdEndsAt && Date.parse(tier.earlyBirdEndsAt) <= nowMs) return false;
  return true;
}

export function earlyBirdRemaining(tier: EventTicketType, alreadySoldEb: number): number | null {
  if (tier.earlyBirdMaxQuantity === null) return null;
  return Math.max(0, tier.earlyBirdMaxQuantity - alreadySoldEb);
}

/**
 * Splits a requested ticket quantity across Early Bird and standard pricing tiers using
 * integer minor units. Automatically switches to standard price once the Early Bird window
 * ends or its max quantity is exhausted.
 */
export function splitTicketQuantityByTier(
  tier: EventTicketType,
  qty: number,
  nowMs: number,
  alreadySoldEb: number,
): TicketSplitLine[] {
  const active = isEarlyBirdActive(tier, nowMs);
  let ebTake = 0;
  if (active && tier.earlyBirdPriceCents !== null) {
    if (tier.earlyBirdMaxQuantity === null) {
      ebTake = qty;
    } else {
      const rem = Math.max(0, tier.earlyBirdMaxQuantity - alreadySoldEb);
      ebTake = Math.min(qty, rem);
    }
  }
  const stdTake = qty - ebTake;
  const out: TicketSplitLine[] = [];

  if (ebTake > 0 && tier.earlyBirdPriceCents !== null) {
    const unit = tier.earlyBirdPriceCents;
    out.push({
      pricingTier: unit === 0 ? 'free' : 'early_bird',
      quantity: ebTake,
      unitPriceCents: unit,
      lineGrossCents: unit * ebTake,
    });
  }
  if (stdTake > 0) {
    const unit = tier.priceCents;
    out.push({
      pricingTier: unit === 0 ? 'free' : 'standard',
      quantity: stdTake,
      unitPriceCents: unit,
      lineGrossCents: unit * stdTake,
    });
  }
  return out;
}

export function resolveEventFeeRule(
  unitPriceCents: number,
  currency: string,
  rules: readonly EventPlatformFeeRule[],
  nowMs: number,
): EventPlatformFeeRule | null {
  const matches = rules
    .filter((r) => {
      if (!r.isActive || r.appliesTo !== 'event' || r.currency !== currency) return false;
      if (r.minUnitPriceCents > unitPriceCents) return false;
      if (r.maxUnitPriceCents !== null && unitPriceCents > r.maxUnitPriceCents) return false;
      if (Date.parse(r.effectiveFrom) > nowMs) return false;
      if (r.effectiveTo !== null && Date.parse(r.effectiveTo) <= nowMs) return false;
      return true;
    })
    .sort((a, b) => Date.parse(b.effectiveFrom) - Date.parse(a.effectiveFrom));
  return matches[0] ?? null;
}

export function computeLinePlatformFeeCents(
  rule: EventPlatformFeeRule | null,
  quantity: number,
  isFirstLineInBooking: boolean,
): { unitFeeCents: number; lineFeeCents: number } {
  if (!rule || rule.fixedFeeCents <= 0) return { unitFeeCents: 0, lineFeeCents: 0 };
  if (rule.feeBasis === 'per_ticket') {
    return {
      unitFeeCents: rule.fixedFeeCents,
      lineFeeCents: rule.fixedFeeCents * quantity,
    };
  }
  const unit = isFirstLineInBooking ? rule.fixedFeeCents : 0;
  return { unitFeeCents: unit, lineFeeCents: unit };
}

export function calculateDiscountTotalCents(grossTotalCents: number, code: DiscountCode): number {
  if (grossTotalCents <= 0) return 0;
  if (code.discountType === 'percent' && code.percentBps !== null) {
    return Math.min(grossTotalCents, Math.floor((grossTotalCents * code.percentBps) / 10000));
  }
  if (code.discountType === 'fixed_amount' && code.amountOffCents !== null) {
    return Math.min(grossTotalCents, code.amountOffCents);
  }
  return 0;
}

/**
 * Distributes a discount integer-exactly across positive line items so lineNetDueCents
 * always sums to grossTotalCents - discountTotalCents with zero rounding drift.
 */
export function distributeDiscountAcrossLines(
  lineGrosses: number[],
  discountTotalCents: number,
): number[] {
  const result = lineGrosses.map(() => 0);
  const grossTotal = lineGrosses.reduce((s, g) => s + g, 0);
  if (discountTotalCents <= 0 || grossTotal <= 0) return result;

  let lastPositiveIdx = -1;
  for (let i = lineGrosses.length - 1; i >= 0; i--) {
    if (lineGrosses[i] > 0) {
      lastPositiveIdx = i;
      break;
    }
  }
  if (lastPositiveIdx === -1) return result;

  let remaining = Math.min(grossTotal, discountTotalCents);
  for (let i = 0; i < lineGrosses.length; i++) {
    const g = lineGrosses[i];
    if (g <= 0) continue;
    const share =
      i === lastPositiveIdx
        ? Math.min(g, remaining)
        : Math.min(g, Math.floor((Math.min(grossTotal, discountTotalCents) * g) / grossTotal));
    result[i] = share;
    remaining -= share;
  }
  return result;
}
