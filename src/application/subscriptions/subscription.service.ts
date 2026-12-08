import { EventType, ReviewDecisionType, SubscriptionStatus } from "@prisma/client";
import { NotFoundError, ValidationError } from "@/domain/errors";
import { minorToMajorUnits, Money } from "@/domain/value-objects/money";
import { vendorDisplayName } from "@/domain/value-objects/vendor-name";
import type { Clock } from "@/domain/ports";
import type {
  AuditRecord,
  AuditRepository,
  ExchangeRateRepository,
  PriceChangeInput,
  PriceChangeRecord,
  ReviewRepository,
  SubscriptionEventInput,
  SubscriptionEventRecord,
  SubscriptionRecord,
  SubscriptionRepository,
  SubscriptionUpdate,
} from "@/domain/repositories";
import { summarizeSpend, type SpendSummary } from "@/application/reporting/spend-summary.service";
import { toBillingCycle } from "@/application/subscriptions/vendor-normalization.service";
import {
  addUtcDays,
  projectRenewals,
  utcDay,
  type RenewalOccurrence,
} from "@/application/subscriptions/renewal-calendar";

export type ManualSubscriptionInput = {
  vendor?: string;
  priceAmount?: number;
  currency?: string;
  billingCycle?: "weekly" | "monthly" | "annual" | "custom" | "unknown";
  nextRenewalDate?: string | null;
};

export type SubscriptionDetail = {
  item: SubscriptionRecord;
  events: SubscriptionEventRecord[];
  priceChanges: PriceChangeRecord[];
};

/** What the spend summary needs to add a converted total. All of it is stored data. */
export type SpendFxDeps = {
  rates: ExchangeRateRepository;
  displayCurrencyFor(userId: string): Promise<string>;
  clock: Clock;
  baseCurrency: string;
  maxRateAgeDays: number;
};

export class SubscriptionService {
  constructor(
    private readonly subscriptions: SubscriptionRepository,
    private readonly audit: AuditRepository,
    private readonly fx?: SpendFxDeps,
  ) {}

  list(userId: string): Promise<SubscriptionRecord[]> {
    return this.subscriptions.listByUser(userId);
  }

  async get(userId: string, id: string): Promise<SubscriptionRecord> {
    const item = await this.subscriptions.getByIdForUser(userId, id);
    if (!item) {
      throw new NotFoundError("Subscription", id);
    }
    return item;
  }

  async getDetail(userId: string, id: string): Promise<SubscriptionDetail> {
    const item = await this.get(userId, id);
    const [events, priceChanges] = await Promise.all([
      this.subscriptions.listEvents(userId, id),
      this.subscriptions.listPriceChanges(userId, id),
    ]);
    return { item, events, priceChanges };
  }

  async spendSummary(userId: string): Promise<SpendSummary> {
    const items = await this.subscriptions.listByUser(userId, [
      SubscriptionStatus.ACTIVE,
      SubscriptionStatus.INACTIVE,
    ]);
    const summary = summarizeSpend(items);
    if (!summary.mixed || !this.fx) {
      return summary;
    }
    // Stored rates only: this never calls the FX provider during a request.
    const [displayCurrency, rates] = await Promise.all([
      this.fx.displayCurrencyFor(userId),
      this.fx.rates.listByBase(this.fx.baseCurrency),
    ]);
    return summarizeSpend(items, {
      displayCurrency,
      baseCurrency: this.fx.baseCurrency,
      rates,
      now: this.fx.clock.now(),
      maxRateAgeDays: this.fx.maxRateAgeDays,
    });
  }

  listUpcomingRenewals(userId: string, days = 30): Promise<SubscriptionRecord[]> {
    if (!Number.isFinite(days) || days < 1 || days > 365) {
      throw new ValidationError("Renewal window must be between 1 and 365 days");
    }
    const from = new Date();
    const to = new Date(from);
    to.setDate(to.getDate() + days);
    return this.subscriptions.listDueRenewals(userId, from, to);
  }

  /**
   * Renewals of the user's ACTIVE subscriptions between two days (inclusive), including later
   * dates projected from each billing cycle. Used by the calendar page and the .ics export.
   */
  async listRenewalOccurrences(userId: string, from: Date, to: Date): Promise<RenewalOccurrence[]> {
    const start = utcDay(from);
    const end = utcDay(to);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end.getTime() < start.getTime()) {
      throw new ValidationError("Renewal range is not valid");
    }
    if (end.getTime() > addUtcDays(start, 366).getTime()) {
      throw new ValidationError("Renewal range must be 366 days or less");
    }
    const items = await this.subscriptions.listByUser(userId, SubscriptionStatus.ACTIVE);
    return projectRenewals(items, start, end);
  }

  listAudit(userId: string, limit = 50): Promise<AuditRecord[]> {
    return this.audit.listByUser(userId, limit);
  }

  async create(userId: string, input: ManualSubscriptionInput): Promise<SubscriptionRecord> {
    const vendorRaw = input.vendor?.trim() ?? "";
    if (!vendorRaw) {
      throw new ValidationError("Vendor is required");
    }
    if (input.priceAmount === undefined || !input.currency) {
      throw new ValidationError("Price and currency are required");
    }
    if (!input.billingCycle) {
      throw new ValidationError("Billing cycle is required");
    }

    const money = Money.fromMajor(input.priceAmount, input.currency);
    const vendorNormalized = vendorDisplayName(vendorRaw);
    const nextRenewalDate = parseOptionalDate(input.nextRenewalDate);

    return this.subscriptions.applyWrite({
      create: {
        userId,
        vendorNormalized,
        vendorRaw,
        status: SubscriptionStatus.ACTIVE,
        priceAmountCents: money.amountCents,
        priceCurrency: money.currency,
        billingCycle: toBillingCycle(input.billingCycle),
        nextRenewalDate,
        lastSeenEmailId: null,
        confidenceScore: 1,
      },
      events: [{ eventType: EventType.CREATED, payload: { source: "manual", input } }],
      audit: {
        userId,
        action: "subscription.create",
        actor: "user",
        details: { vendorNormalized, source: "manual" },
      },
    });
  }

  async update(userId: string, id: string, input: ManualSubscriptionInput): Promise<SubscriptionRecord> {
    const item = await this.get(userId, id);
    const data: SubscriptionUpdate = {};
    const events: SubscriptionEventInput[] = [];
    let priceChange: PriceChangeInput | undefined;

    if (input.vendor !== undefined) {
      const vendorRaw = input.vendor.trim();
      if (!vendorRaw) {
        throw new ValidationError("Vendor is required");
      }
      data.vendorRaw = vendorRaw;
      data.vendorNormalized = vendorDisplayName(vendorRaw);
    }

    if (input.billingCycle !== undefined) {
      data.billingCycle = toBillingCycle(input.billingCycle);
    }

    if (input.nextRenewalDate !== undefined) {
      data.nextRenewalDate = parseOptionalDate(input.nextRenewalDate);
    }

    if (input.priceAmount !== undefined || input.currency !== undefined) {
      const money = Money.fromMajor(
        input.priceAmount ?? minorToMajorUnits(item.priceAmountCents, item.priceCurrency),
        input.currency ?? item.priceCurrency,
      );
      data.priceAmountCents = money.amountCents;
      data.priceCurrency = money.currency;
      if (money.amountCents !== item.priceAmountCents || money.currency !== item.priceCurrency) {
        priceChange = {
          oldAmountCents: item.priceAmountCents,
          newAmountCents: money.amountCents,
          currency: money.currency,
          // The row has one `currency` for the new amount; without this the history would
          // show the old amount in the new currency (10.00 USD -> 9.00 EUR read as 10.00 EUR).
          oldCurrency: money.currency === item.priceCurrency ? null : item.priceCurrency,
        };
        events.push({
          eventType: EventType.PRICE_CHANGED,
          payload: {
            oldAmountCents: item.priceAmountCents,
            newAmountCents: money.amountCents,
            oldCurrency: item.priceCurrency,
            newCurrency: money.currency,
          },
        });
      }
    }

    const renewalChanged =
      input.nextRenewalDate !== undefined &&
      (item.nextRenewalDate?.toISOString() ?? null) !== (data.nextRenewalDate?.toISOString() ?? null);
    if (renewalChanged) {
      events.push({
        eventType: EventType.RENEWED,
        payload: {
          previousRenewalDate: item.nextRenewalDate?.toISOString() ?? null,
          nextRenewalDate: data.nextRenewalDate?.toISOString() ?? null,
          source: "manual",
        },
      });
    }

    const vendorChanged =
      (data.vendorNormalized !== undefined && data.vendorNormalized !== item.vendorNormalized) ||
      (data.vendorRaw !== undefined && data.vendorRaw !== item.vendorRaw);
    const cycleChanged = data.billingCycle !== undefined && data.billingCycle !== item.billingCycle;
    if (vendorChanged || cycleChanged) {
      events.push({
        eventType: EventType.UPDATED,
        payload: {
          vendorNormalized: data.vendorNormalized ?? item.vendorNormalized,
          billingCycle: data.billingCycle ?? item.billingCycle,
        },
      });
    }

    if (events.length === 0) {
      if (
        input.vendor === undefined &&
        input.priceAmount === undefined &&
        input.currency === undefined &&
        input.billingCycle === undefined &&
        input.nextRenewalDate === undefined
      ) {
        throw new ValidationError("No subscription changes were provided");
      }
      return item;
    }

    return this.subscriptions.applyWrite({
      update: { id, data },
      events,
      priceChange,
      audit: {
        userId,
        action: "subscription.update",
        actor: "user",
        details: { subscriptionId: id, fields: Object.keys(data) },
      },
    });
  }

  async cancel(userId: string, id: string): Promise<SubscriptionRecord> {
    const item = await this.get(userId, id);
    if (item.status === SubscriptionStatus.CANCELED) {
      throw new ValidationError("Subscription is already canceled");
    }
    return this.subscriptions.applyWrite({
      update: { id, data: { status: SubscriptionStatus.CANCELED } },
      events: [{ eventType: EventType.CANCELED, payload: { previousStatus: item.status } }],
      audit: {
        userId,
        action: "subscription.cancel",
        actor: "user",
        details: { subscriptionId: id },
      },
    });
  }
}

export type ReviewConfirmInput = {
  vendorNormalized?: string;
  priceAmount?: number;
  currency?: string;
  billingCycle?: "weekly" | "monthly" | "annual" | "custom" | "unknown";
  nextRenewalDate?: string | null;
  notes?: string;
};

export class ReviewService {
  constructor(
    private readonly subscriptions: SubscriptionRepository,
    private readonly reviews: ReviewRepository,
  ) {}

  listPending(userId: string): Promise<SubscriptionRecord[]> {
    return this.subscriptions.listByUser(userId, SubscriptionStatus.PENDING_REVIEW);
  }

  async confirm(userId: string, id: string, input: ReviewConfirmInput = {}): Promise<SubscriptionRecord> {
    const item = await this.requirePending(userId, id);
    const edited = Boolean(
      input.vendorNormalized || input.priceAmount || input.currency || input.billingCycle || input.nextRenewalDate !== undefined,
    );

    let priceAmountCents = item.priceAmountCents;
    let priceCurrency = item.priceCurrency;
    if (input.priceAmount !== undefined || input.currency) {
      const money = Money.fromMajor(
        input.priceAmount ?? minorToMajorUnits(item.priceAmountCents, item.priceCurrency),
        input.currency ?? item.priceCurrency,
      );
      priceAmountCents = money.amountCents;
      priceCurrency = money.currency;
    }

    const updated = await this.subscriptions.applyWrite({
      update: {
        id,
        data: {
          status: SubscriptionStatus.ACTIVE,
          vendorNormalized: input.vendorNormalized ?? item.vendorNormalized,
          priceAmountCents,
          priceCurrency,
          billingCycle: input.billingCycle ? toBillingCycle(input.billingCycle) : item.billingCycle,
          nextRenewalDate: input.nextRenewalDate ? new Date(input.nextRenewalDate) : item.nextRenewalDate,
          reviewReason: null,
        },
      },
      events: [{ eventType: EventType.REVIEW_CONFIRMED, payload: { edited, input } }],
      audit: {
        userId,
        action: "review.confirm",
        actor: "user",
        details: { subscriptionId: id, edited },
      },
    });

    // Secondary, human-readable decision log — the subscription's own status and event
    // history (just committed above) is already the source of truth for what happened.
    await this.reviews.recordDecision({
      subscriptionId: id,
      userId,
      decision: edited ? ReviewDecisionType.EDIT_AND_CONFIRM : ReviewDecisionType.CONFIRM,
      notes: input.notes,
      editedPayload: edited ? (input as object) : undefined,
    });
    return updated;
  }

  async dismiss(userId: string, id: string, notes?: string): Promise<SubscriptionRecord> {
    await this.requirePending(userId, id);
    const updated = await this.subscriptions.applyWrite({
      update: {
        id,
        data: { status: SubscriptionStatus.DISMISSED, reviewReason: notes ?? "dismissed_by_user" },
      },
      events: [{ eventType: EventType.REVIEW_DISMISSED, payload: { notes: notes ?? null } }],
      audit: {
        userId,
        action: "review.dismiss",
        actor: "user",
        details: { subscriptionId: id },
      },
    });

    await this.reviews.recordDecision({
      subscriptionId: id,
      userId,
      decision: ReviewDecisionType.DISMISS,
      notes,
    });
    return updated;
  }

  private async requirePending(userId: string, id: string): Promise<SubscriptionRecord> {
    const item = await this.subscriptions.getByIdForUser(userId, id);
    if (!item) {
      throw new NotFoundError("Subscription", id);
    }
    if (item.status !== SubscriptionStatus.PENDING_REVIEW) {
      throw new ValidationError("Only pending review items can be resolved");
    }
    return item;
  }
}

function parseOptionalDate(value?: string | null): Date | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError("Renewal date must be a valid date");
  }
  return parsed;
}
