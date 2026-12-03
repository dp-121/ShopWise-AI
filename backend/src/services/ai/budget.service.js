import { randomUUID } from "node:crypto";
import BudgetPeriod from "../../models/BudgetPeriod.js";
import BudgetReservation from "../../models/BudgetReservation.js";
import UsageLog from "../../models/UsageLog.js";
import { env } from "../../config/env.js";
import { httpError } from "../../utils/httpError.js";

function configuration() {
  const limit = env.aiBudgetLimitMinorUnits;
  const warning =
    env.aiBudgetWarningMinorUnits ??
    (Number.isSafeInteger(limit) ? Math.floor(limit * 0.8) : null);

  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw httpError(
      503,
      "AI_BUDGET_NOT_CONFIGURED",
      "A positive AI budget limit must be configured before provider calls.",
    );
  }

  if (
    !Number.isSafeInteger(warning) ||
    warning < 1 ||
    warning > limit ||
    !/^[A-Z]{3}$/.test(env.aiBudgetCurrency) ||
    !["daily", "monthly"].includes(env.aiBudgetPeriod)
  ) {
    throw httpError(
      503,
      "AI_BUDGET_CONFIGURATION_INVALID",
      "The AI budget period, warning threshold, or currency is invalid.",
    );
  }

  return {
    limit,
    warning,
    currency: env.aiBudgetCurrency,
    period: env.aiBudgetPeriod,
  };
}

function getPeriodRange(now, period) {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();

  if (period === "daily") {
    const start = new Date(Date.UTC(year, month, day));
    const end = new Date(Date.UTC(year, month, day + 1));
    return {
      periodKey: start.toISOString().slice(0, 10),
      periodStart: start,
      periodEnd: end,
    };
  }

  const start = new Date(Date.UTC(year, month, 1));
  const end = new Date(Date.UTC(year, month + 1, 1));
  return {
    periodKey: start.toISOString().slice(0, 7),
    periodStart: start,
    periodEnd: end,
  };
}

async function getCurrentPeriod() {
  const settings = configuration();
  const range = getPeriodRange(new Date(), settings.period);
  let period;

  try {
    period = await BudgetPeriod.findOneAndUpdate(
      { periodKey: range.periodKey },
      {
        $setOnInsert: {
          ...range,
          configuredLimitMinorUnits: settings.limit,
          warningThresholdMinorUnits: settings.warning,
          committedMinorUnits: 0,
          reservedMinorUnits: 0,
          currency: settings.currency,
          activeReservations: [],
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
  } catch (error) {
    if (error?.code === 11000) {
      period = await BudgetPeriod.findOne({ periodKey: range.periodKey });
    } else {
      throw error;
    }
  }

  if (!period) {
    throw httpError(
      503,
      "AI_BUDGET_CONFIGURATION_INVALID",
      "The current AI budget period could not be loaded.",
    );
  }
  if (period.currency !== settings.currency) {
    throw httpError(
      503,
      "AI_BUDGET_CONFIGURATION_INVALID",
      "The AI budget currency cannot change during an active period.",
    );
  }

  return period;
}

function estimateMaximumCost(route, promptBytes) {
  const { inputMinorUnitsPerMillionTokens, outputMinorUnitsPerMillionTokens } =
    route.pricing;
  const safetyBasisPoints = route.safetyReserveBasisPoints;
  const baseCost =
    BigInt(promptBytes) * BigInt(inputMinorUnitsPerMillionTokens) +
    BigInt(route.maxOutputTokens) * BigInt(outputMinorUnitsPerMillionTokens);
  const million = 1_000_000n;
  const unreserved = (baseCost + million - 1n) / million;
  const reserved =
    (unreserved * BigInt(safetyBasisPoints) + 9999n) / 10000n;

  if (reserved > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw httpError(
      400,
      "AI_COST_ESTIMATE_TOO_LARGE",
      "The estimated provider cost exceeds the supported accounting range.",
    );
  }

  return Number(reserved);
}

function providerEnum(provider) {
  return provider.toUpperCase();
}

async function createReservationRecord({
  reservationId,
  providerAttemptId,
  workflowId,
  requestId,
  taskType,
  provider,
  route,
  routeRole,
  attemptNumber,
  periodKey,
  estimatedCostMinorUnits,
  expiresAt,
  currency,
  status,
}) {
  const [reservation] = await BudgetReservation.create([
    {
      reservationId,
      providerAttemptId,
      workflowId,
      requestId,
      taskType,
      provider: providerEnum(provider),
      modelIdentifier: route.modelIdentifier,
      routeRole,
      attemptNumber,
      periodKey,
      estimatedCostMinorUnits,
      status,
      expiresAt,
      currency,
    },
  ]);
  return reservation;
}

async function removeReservationFromPeriod(periodKey, reservationId, amount) {
  const result = await BudgetPeriod.updateOne(
    {
      periodKey,
      reservedMinorUnits: { $gte: amount },
      "activeReservations.reservationId": reservationId,
    },
    {
      $inc: { reservedMinorUnits: -amount },
      $pull: { activeReservations: { reservationId } },
    },
  );

  if (result.modifiedCount !== 1) {
    throw httpError(
      503,
      "AI_BUDGET_RECONCILIATION_REQUIRED",
      "A provider reservation could not be safely reconciled.",
    );
  }
}

export async function reserveProviderAttempt({
  workflowId,
  requestId,
  taskType,
  route,
  routeRole,
  attemptNumber,
  promptBytes,
}) {
  await expireStaleReservations();
  const period = await getCurrentPeriod();
  const settings = configuration();
  const reservationId = randomUUID();
  const providerAttemptId = randomUUID();
  const estimatedCostMinorUnits = estimateMaximumCost(route, promptBytes);
  const expiresAt = new Date(
    Date.now() +
      Math.max(
        env.aiReservationTtlMs >= 30000 && env.aiReservationTtlMs <= 3600000
          ? env.aiReservationTtlMs
          : 600000,
        route.timeoutMs + 30000,
      ),
  );

  const reservation = await createReservationRecord({
    reservationId,
    providerAttemptId,
    workflowId,
    requestId,
    taskType,
    provider: route.provider,
    route,
    routeRole,
    attemptNumber,
    periodKey: period.periodKey,
    estimatedCostMinorUnits,
    expiresAt,
    currency: settings.currency,
    status: "RESERVING",
  });

  const reservedPeriod = await BudgetPeriod.findOneAndUpdate(
    {
      _id: period._id,
      $expr: {
        $lte: [
          {
            $add: [
              "$committedMinorUnits",
              "$reservedMinorUnits",
              estimatedCostMinorUnits,
            ],
          },
          "$configuredLimitMinorUnits",
        ],
      },
    },
    {
      $inc: { reservedMinorUnits: estimatedCostMinorUnits },
      $push: {
        activeReservations: {
          reservationId,
          estimatedCostMinorUnits,
          expiresAt,
        },
      },
    },
    { new: true },
  );

  if (!reservedPeriod) {
    await BudgetReservation.updateOne(
      { _id: reservation._id, status: "RESERVING" },
      { $set: { status: "FAILED" } },
    );

    return {
      allowed: false,
      providerAttemptId,
      reservationId,
      estimatedCostMinorUnits,
      periodKey: period.periodKey,
      currency: settings.currency,
    };
  }

  try {
    const claimed = await BudgetReservation.updateOne(
      { _id: reservation._id, status: "RESERVING" },
      { $set: { status: "RESERVED" } },
    );
    if (claimed.modifiedCount !== 1) {
      throw new Error("Budget reservation could not move to RESERVED.");
    }
    reservation.status = "RESERVED";

    return {
      allowed: true,
      reservation,
      providerAttemptId,
      reservationId,
      estimatedCostMinorUnits,
      periodKey: period.periodKey,
      currency: settings.currency,
      period: reservedPeriod,
    };
  } catch (error) {
    await removeReservationFromPeriod(
      period.periodKey,
      reservationId,
      estimatedCostMinorUnits,
    );
    await BudgetReservation.updateOne(
      { _id: reservation._id, status: { $in: ["RESERVING", "RESERVED"] } },
      { $set: { status: "FAILED" } },
    );
    throw error;
  }
}

export async function markReservationCalling(reservationId) {
  const result = await BudgetReservation.updateOne(
    { reservationId, status: "RESERVED" },
    { $set: { status: "CALLING" } },
  );

  if (result.modifiedCount !== 1) {
    throw httpError(
      503,
      "AI_BUDGET_RESERVATION_FAILED",
      "The provider attempt could not claim its budget reservation.",
    );
  }
}

export async function reconcileProviderAttempt({
  reservationId,
  actualCostMinorUnits,
  targetStatus,
}) {
  if (!["COMMITTED", "RELEASED", "EXPIRED"].includes(targetStatus)) {
    throw new TypeError("Unsupported budget reconciliation status.");
  }

  let reservation = await BudgetReservation.findOne({ reservationId });
  if (!reservation) {
    throw httpError(
      503,
      "AI_BUDGET_RESERVATION_FAILED",
      "The provider reservation could not be found.",
    );
  }

  if (["COMMITTED", "RELEASED", "EXPIRED", "FAILED"].includes(reservation.status)) {
    return reservation;
  }

  if (reservation.status !== "RECONCILING") {
    const finalCost =
      actualCostMinorUnits === null
        ? 0
        : actualCostMinorUnits;
    if (!Number.isSafeInteger(finalCost) || finalCost < 0) {
      throw new TypeError("The reconciled provider cost must be a non-negative integer.");
    }

    const result = await BudgetReservation.updateOne(
      {
        _id: reservation._id,
        status: { $in: ["RESERVING", "RESERVED", "CALLING"] },
      },
      {
        $set: {
          status: "RECONCILING",
          actualCostMinorUnits,
          committedMinorUnits: finalCost,
          releasedMinorUnits: Math.max(
            0,
            reservation.estimatedCostMinorUnits - finalCost,
          ),
          reconciliationStatus: targetStatus,
        },
      },
    );

    if (result.modifiedCount !== 1) {
      reservation = await BudgetReservation.findById(reservation._id);
      if (reservation.status !== "RECONCILING") {
        return reservation;
      }
    } else {
      reservation = await BudgetReservation.findById(reservation._id);
    }
  }

  const finalCost = reservation.committedMinorUnits;
  const periodUpdate = await BudgetPeriod.updateOne(
    {
      periodKey: reservation.periodKey,
      reservedMinorUnits: { $gte: reservation.estimatedCostMinorUnits },
      "activeReservations.reservationId": reservation.reservationId,
      $expr: {
        $lte: [
          {
            $add: [
              {
                $subtract: [
                  { $add: ["$committedMinorUnits", "$reservedMinorUnits"] },
                  reservation.estimatedCostMinorUnits,
                ],
              },
              finalCost,
            ],
          },
          "$configuredLimitMinorUnits",
        ],
      },
    },
    {
      $inc: {
        reservedMinorUnits: -reservation.estimatedCostMinorUnits,
        committedMinorUnits: finalCost,
      },
      $pull: {
        activeReservations: { reservationId: reservation.reservationId },
      },
    },
  );

  if (periodUpdate.modifiedCount !== 1) {
    const period = await BudgetPeriod.findOne({
      periodKey: reservation.periodKey,
      "activeReservations.reservationId": reservation.reservationId,
    });

    if (period) {
      throw httpError(
        503,
        "AI_BUDGET_RECONCILIATION_REQUIRED",
        "Provider usage exceeded its reserved budget; the reservation remains held for review.",
      );
    }
  }

  await BudgetReservation.updateOne(
    { _id: reservation._id, status: "RECONCILING" },
    { $set: { status: reservation.reconciliationStatus } },
  );

  return BudgetReservation.findById(reservation._id);
}

async function expireStaleReservations() {
  const now = new Date();
  const stale = await BudgetReservation.find({
    status: { $in: ["RESERVING", "RESERVED", "CALLING", "RECONCILING"] },
    expiresAt: { $lte: now },
  })
    .sort({ expiresAt: 1 })
    .limit(100);

  for (const reservation of stale) {
    const providerWasCalled =
      reservation.status === "CALLING" ||
      (reservation.status === "RECONCILING" &&
        reservation.actualCostMinorUnits !== null);
    await reconcileProviderAttempt({
      reservationId: reservation.reservationId,
      actualCostMinorUnits: providerWasCalled
        ? reservation.estimatedCostMinorUnits
        : null,
      targetStatus: providerWasCalled ? "EXPIRED" : "RELEASED",
    });

    if (providerWasCalled) {
      try {
        await UsageLog.create({
          workflowId: reservation.workflowId,
          requestId: reservation.requestId,
          providerAttemptId: reservation.providerAttemptId,
          taskType: reservation.taskType,
          provider: reservation.provider,
          modelIdentifier: reservation.modelIdentifier,
          routeRole: reservation.routeRole,
          attemptNumber: reservation.attemptNumber,
          outcome: "FAILED",
          usageSource: "UNAVAILABLE",
          estimatedCostMinorUnits: reservation.estimatedCostMinorUnits,
          costMinorUnits: reservation.estimatedCostMinorUnits,
          costSource: "BOUNDED_ESTIMATE",
          currency: reservation.currency,
          errorCategory: "RESERVATION_EXPIRED",
        });
      } catch (error) {
        if (error?.code !== 11000) {
          throw error;
        }
      }
    }
  }

  const periodsWithExpiredClaims = await BudgetPeriod.find({
    "activeReservations.expiresAt": { $lte: now },
  }).select("periodKey activeReservations");

  for (const period of periodsWithExpiredClaims) {
    for (const claim of period.activeReservations) {
      if (claim.expiresAt > now) {
        continue;
      }

      const reservationExists = await BudgetReservation.exists({
        reservationId: claim.reservationId,
      });
      if (reservationExists) {
        continue;
      }

      const result = await BudgetPeriod.updateOne(
        {
          periodKey: period.periodKey,
          reservedMinorUnits: { $gte: claim.estimatedCostMinorUnits },
          activeReservations: {
            $elemMatch: {
              reservationId: claim.reservationId,
              expiresAt: { $lte: now },
            },
          },
        },
        {
          $inc: { reservedMinorUnits: -claim.estimatedCostMinorUnits },
          $pull: { activeReservations: { reservationId: claim.reservationId } },
        },
      );

      if (result.modifiedCount !== 1) {
        throw httpError(
          503,
          "AI_BUDGET_RECONCILIATION_REQUIRED",
          "An expired provider reservation claim could not be safely released.",
        );
      }
    }
  }
}

export async function getBudgetSnapshot() {
  if (!Number.isSafeInteger(env.aiBudgetLimitMinorUnits) || env.aiBudgetLimitMinorUnits < 1) {
    return {
      configured: false,
      periodKey: null,
      currency: env.aiBudgetCurrency,
      limitMinorUnits: null,
      warningThresholdMinorUnits: null,
      committedMinorUnits: null,
      reservedMinorUnits: null,
      remainingMinorUnits: null,
      activeReservationCount: 0,
    };
  }

  await expireStaleReservations();
  const period = await getCurrentPeriod();

  return {
    configured: true,
    periodKey: period.periodKey,
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
    currency: period.currency,
    limitMinorUnits: period.configuredLimitMinorUnits,
    warningThresholdMinorUnits: period.warningThresholdMinorUnits,
    committedMinorUnits: period.committedMinorUnits,
    reservedMinorUnits: period.reservedMinorUnits,
    remainingMinorUnits: Math.max(
      0,
      period.configuredLimitMinorUnits -
        period.committedMinorUnits -
        period.reservedMinorUnits,
    ),
    activeReservationCount: period.activeReservations.length,
  };
}
