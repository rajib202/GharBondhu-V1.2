import type {
  BookingEstimateItem,
  BookingEstimateRecord,
  BookingRecord,
  CommissionBreakdown,
  EstimateChargeType,
  InvoiceBreakdown,
  InvoiceBreakdownSection,
  InvoiceRecord,
  PartsExpectation,
  PricingType,
  ProviderPrepStatus,
} from './types.ts';

export const ROUND_2 = (n: number): number => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export const PARTS_EXPECTATION_LABELS: Record<PartsExpectation, string> = {
  yes: 'Yes, parts or materials may be needed',
  no: 'No parts expected',
  unsure: 'Not sure — check on inspection',
};

export const PROVIDER_PREP_LABELS: Record<ProviderPrepStatus, string> = {
  no_parts_expected: 'No parts expected',
  parts_may_be_required: 'Parts may be required',
  parts_prepared: 'Parts prepared',
  inspection_required: 'Inspection required',
};

export const ESTIMATE_CHARGE_LABELS: Record<EstimateChargeType, string> = {
  labour: 'Additional Labour',
  additional_service: 'Additional Service',
  replacement_part: 'Replacement Part',
  material: 'Material / Consumable',
};

export const ESTIMATE_STATUS_LABELS: Record<string, string> = {
  none: 'No Estimate Submitted',
  pending_approval: 'Awaiting Customer Approval',
  clarification_requested: 'Clarification Requested',
  approved: 'Approved',
  rejected: 'Rejected',
  superseded: 'Superseded',
};

export function formatPricingModelLabel(
  pricingType: PricingType,
  price: number,
  priceUnit?: string
): string {
  const formatted = `₹${Math.round(Number(price) || 0).toLocaleString('en-IN')}`;
  if (pricingType === 'fixed') {
    return `Fixed ${formatted}${priceUnit ? ` · ${priceUnit}` : ''}`;
  }
  if (pricingType === 'minimum') {
    return `Starting from ${formatted}${priceUnit ? ` · ${priceUnit}` : ''}`;
  }
  return price > 0 ? `Inspection quote (from ${formatted})` : 'On inspection quote';
}

export function formatPricingTypeShort(pricingType: PricingType): string {
  if (pricingType === 'fixed') return 'Fixed Price';
  if (pricingType === 'minimum') return 'Minimum / Starting Charge';
  return 'Inspection Quote';
}

export interface EstimateItemInput {
  chargeType: EstimateChargeType;
  description: string;
  quantity: number;
  unitPrice: number;
  reason?: string;
  isUnavailable?: boolean;
  isUnused?: boolean;
}

export interface EstimateTotals {
  normalizedItems: BookingEstimateItem[];
  baseServiceAmount: number;
  additionalLabourAmount: number;
  additionalServiceAmount: number;
  partsAmount: number;
  materialsAmount: number;
  additionalTotal: number;
  proposedTotal: number;
}

/**
 * Validates itemized additional work and computes server-authoritative totals.
 * - Rejects non-positive quantities or negative unit prices.
 * - Rejects duplicate normalized (chargeType + description) entries.
 * - Unused items contribute ₹0 to proposed total while remaining visible for audit clarity.
 */
export function calculateEstimateTotals(
  baseServiceAmount: number,
  items: EstimateItemInput[]
): EstimateTotals {
  const base = ROUND_2(Math.max(0, Number(baseServiceAmount) || 0));
  if (!Number.isFinite(base)) {
    throw new Error('Invalid base service amount.');
  }

  const seenKeys = new Set<string>();
  const normalizedItems: BookingEstimateItem[] = [];
  let additionalLabourAmount = 0;
  let additionalServiceAmount = 0;
  let partsAmount = 0;
  let materialsAmount = 0;

  for (const raw of items) {
    const description = String(raw.description || '').trim();
    if (description.length < 2) {
      throw new Error('Each estimate item requires a clear description (at least 2 characters).');
    }

    const quantity = ROUND_2(Number(raw.quantity));
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1000) {
      throw new Error(`Quantity for "${description}" must be greater than 0.`);
    }

    const unitPrice = ROUND_2(Number(raw.unitPrice));
    if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 10_000_000) {
      throw new Error(`Unit price for "${description}" cannot be negative.`);
    }

    const dedupeKey = `${raw.chargeType}::${description.toLowerCase().replace(/\s+/g, ' ')}`;
    if (seenKeys.has(dedupeKey)) {
      throw new Error(`Duplicate estimate item detected: "${description}". Combine quantities instead.`);
    }
    seenKeys.add(dedupeKey);

    const isUnavailable = Boolean(raw.isUnavailable);
    const isUnused = Boolean(raw.isUnused);
    const lineTotal = isUnused ? 0 : ROUND_2(quantity * unitPrice);

    normalizedItems.push({
      chargeType: raw.chargeType,
      description,
      quantity,
      unitPrice,
      totalAmount: lineTotal,
      reason: String(raw.reason || '').trim(),
      isUnavailable,
      isUnused,
    });

    if (raw.chargeType === 'labour') additionalLabourAmount += lineTotal;
    else if (raw.chargeType === 'additional_service') additionalServiceAmount += lineTotal;
    else if (raw.chargeType === 'replacement_part') partsAmount += lineTotal;
    else if (raw.chargeType === 'material') materialsAmount += lineTotal;
  }

  additionalLabourAmount = ROUND_2(additionalLabourAmount);
  additionalServiceAmount = ROUND_2(additionalServiceAmount);
  partsAmount = ROUND_2(partsAmount);
  materialsAmount = ROUND_2(materialsAmount);

  const additionalTotal = ROUND_2(
    additionalLabourAmount + additionalServiceAmount + partsAmount + materialsAmount
  );
  const proposedTotal = ROUND_2(base + additionalTotal);

  return {
    normalizedItems,
    baseServiceAmount: base,
    additionalLabourAmount,
    additionalServiceAmount,
    partsAmount,
    materialsAmount,
    additionalTotal,
    proposedTotal,
  };
}

/**
 * Transparent Commission Split Rule (GharBondhu Stage 3):
 * - Existing rule precedence preserved: provider > category + city > category > city > global.
 * - Platform commission % applies ONLY to service/labour value:
 *   baseServiceAmount + approved labour + approved additional_service.
 * - Approved replacement_part & material items are pass-through reimbursements at 0% commission
 *   (100% reimbursed to the provider) so commission is never double-charged on parts.
 */
export function calculateFlexibleCommission(params: {
  baseServiceAmount: number;
  approvedEstimate?: Pick<
    BookingEstimateRecord,
    'additionalLabourAmount' | 'additionalServiceAmount' | 'partsAmount' | 'materialsAmount' | 'status'
  > | null;
  platformPercent: number;
  providerPercent?: number;
}): CommissionBreakdown {
  const platformPercent = ROUND_2(Math.min(100, Math.max(0, Number(params.platformPercent) || 0)));
  const providerPercent = ROUND_2(
    params.providerPercent !== undefined ? Number(params.providerPercent) : 100 - platformPercent
  );

  const est =
    params.approvedEstimate && params.approvedEstimate.status === 'approved'
      ? params.approvedEstimate
      : null;

  const baseServiceAmount = ROUND_2(Math.max(0, Number(params.baseServiceAmount) || 0));
  const approvedLabourAmount = est ? ROUND_2(Math.max(0, Number(est.additionalLabourAmount) || 0)) : 0;
  const approvedAdditionalServiceAmount = est
    ? ROUND_2(Math.max(0, Number(est.additionalServiceAmount) || 0))
    : 0;
  const replacementPartsAmount = est ? ROUND_2(Math.max(0, Number(est.partsAmount) || 0)) : 0;
  const materialsAmount = est ? ROUND_2(Math.max(0, Number(est.materialsAmount) || 0)) : 0;

  const commissionableAmount = ROUND_2(
    baseServiceAmount + approvedLabourAmount + approvedAdditionalServiceAmount
  );
  const passThroughPartsAmount = ROUND_2(replacementPartsAmount + materialsAmount);

  const platformCommission = ROUND_2((commissionableAmount * platformPercent) / 100);
  const providerServiceShare = ROUND_2(commissionableAmount - platformCommission);
  const providerTotalEarning = ROUND_2(providerServiceShare + passThroughPartsAmount);

  return {
    baseServiceAmount,
    approvedLabourAmount,
    approvedAdditionalServiceAmount,
    commissionableAmount,
    replacementPartsAmount,
    materialsAmount,
    passThroughPartsAmount,
    platformPercent,
    providerPercent,
    platformCommission,
    providerServiceShare,
    providerTotalEarning,
    rule: 'Commission applies to base service, approved labour, and additional services. Replacement parts and materials are 0% commission pass-through reimbursements.',
  };
}

export function getLatestApprovedEstimate(
  estimates?: BookingEstimateRecord[] | null
): BookingEstimateRecord | null {
  if (!estimates || estimates.length === 0) return null;
  const approved = estimates.filter((e) => e.status === 'approved');
  if (approved.length === 0) return null;
  return approved.reduce((latest, cur) =>
    cur.revisionNumber > latest.revisionNumber ? cur : latest
  );
}

export function getLatestActiveEstimate(
  estimates?: BookingEstimateRecord[] | null
): BookingEstimateRecord | null {
  if (!estimates || estimates.length === 0) return null;
  return estimates.reduce((latest, cur) =>
    cur.revisionNumber > latest.revisionNumber ? cur : latest
  );
}

/**
 * Computes percentage increase of an estimate over the original base amount
 * so admins can easily review unusually large price revisions.
 */
export function getPriceIncreasePercent(baseAmount: number, proposedTotal: number): number | null {
  const base = Number(baseAmount) || 0;
  const proposed = Number(proposedTotal) || 0;
  if (base <= 0 || proposed <= base) return null;
  return Math.round(((proposed - base) / base) * 100);
}

export function buildInvoiceBreakdown(
  booking: Pick<
    BookingRecord,
    'serviceName' | 'baseAmount' | 'quotedAmount' | 'pricingType' | 'estimates'
  > | null | undefined,
  invoice: Pick<InvoiceRecord, 'subtotal' | 'taxAmount' | 'totalAmount'>
): InvoiceBreakdown {
  const approved = booking ? getLatestApprovedEstimate(booking.estimates) : null;
  const baseServiceAmount = approved
    ? ROUND_2(approved.baseServiceAmount)
    : ROUND_2(booking?.baseAmount ?? invoice.subtotal);

  const taxAmount = ROUND_2(Math.max(0, Number(invoice.taxAmount) || 0));

  const sections: InvoiceBreakdownSection[] = [
    {
      key: 'base',
      label:
        booking?.pricingType === 'minimum'
          ? 'Original Minimum / Base Service Charge'
          : booking?.pricingType === 'quotation'
            ? 'Agreed Base Quote'
            : 'Original Fixed Service Charge',
      amount: baseServiceAmount,
      items: [
        {
          description: booking?.serviceName || 'Scheduled Service',
          quantity: 1,
          unitPrice: baseServiceAmount,
          totalAmount: baseServiceAmount,
        },
      ],
    },
  ];

  const byType = (type: EstimateChargeType) =>
    (approved?.items || [])
      .filter((i) => i.chargeType === type && !i.isUnused && i.totalAmount > 0)
      .map((i) => ({
        description: i.description,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        totalAmount: i.totalAmount,
      }));

  const labourItems = byType('labour');
  const additionalServiceItems = byType('additional_service');
  const partItems = byType('replacement_part');
  const materialItems = byType('material');

  const additionalLabourAmount = approved ? ROUND_2(approved.additionalLabourAmount) : 0;
  const additionalServiceAmount = approved ? ROUND_2(approved.additionalServiceAmount) : 0;
  const replacementPartsAmount = approved ? ROUND_2(approved.partsAmount) : 0;
  const materialsAmount = approved ? ROUND_2(approved.materialsAmount) : 0;

  if (additionalLabourAmount > 0 || labourItems.length > 0) {
    sections.push({
      key: 'labour',
      label: 'Approved Additional Labour',
      amount: additionalLabourAmount,
      items: labourItems,
    });
  }
  if (additionalServiceAmount > 0 || additionalServiceItems.length > 0) {
    sections.push({
      key: 'additional_service',
      label: 'Approved Additional Work',
      amount: additionalServiceAmount,
      items: additionalServiceItems,
    });
  }
  if (replacementPartsAmount > 0 || partItems.length > 0) {
    sections.push({
      key: 'replacement_part',
      label: 'Approved Replacement Parts',
      amount: replacementPartsAmount,
      items: partItems,
    });
  }
  if (materialsAmount > 0 || materialItems.length > 0) {
    sections.push({
      key: 'material',
      label: 'Approved Materials & Consumables',
      amount: materialsAmount,
      items: materialItems,
    });
  }
  if (taxAmount > 0) {
    sections.push({
      key: 'tax',
      label: 'Applicable Taxes',
      amount: taxAmount,
      items: [],
    });
  }

  const finalTotal = ROUND_2(
    approved ? approved.proposedTotal + taxAmount : Number(invoice.totalAmount) || 0
  );

  return {
    baseServiceAmount,
    additionalLabourAmount,
    additionalServiceAmount,
    replacementPartsAmount,
    materialsAmount,
    taxAmount,
    finalTotal,
    approvedRevisionNumber: approved ? approved.revisionNumber : null,
    sections,
  };
}
