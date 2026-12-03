import AIWorkflow from "../../models/AIWorkflow.js";
import AuditLog from "../../models/AuditLog.js";
import BudgetReservation from "../../models/BudgetReservation.js";
import Invoice from "../../models/Invoice.js";
import Order from "../../models/Order.js";
import UsageLog from "../../models/UsageLog.js";
import { toAuditDto } from "../auditOperations.service.js";
import { httpError } from "../../utils/httpError.js";
import { getBudgetSnapshot } from "./budget.service.js";
import { listTaskRouteSnapshots } from "./routeConfig.service.js";

const workflowStatuses = [
  "PROCESSING",
  "SUCCEEDED",
  "NEEDS_REVIEW",
  "FAILED",
  "BUDGET_BLOCKED",
];

function createdAtFilter(from, to) {
  if (!from) {
    return null;
  }

  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return { $gte: start, $lt: end };
}

function workflowSummary(workflow) {
  return {
    id: workflow._id,
    workflowType: workflow.workflowType,
    entityType: workflow.entityType,
    entityId: workflow.entityId,
    status: workflow.status,
    selectedRoute: workflow.selectedRoute,
    agreement: workflow.agreement,
    retryCount: workflow.retryCount,
    budgetDecision: workflow.budgetDecision,
    errorCode: workflow.errorCode,
    createdAt: workflow.createdAt,
    updatedAt: workflow.updatedAt,
  };
}

function dateBoundedMatch(query) {
  const createdAt = createdAtFilter(query.from, query.to);
  return {
    ...(query.workflowType ? { workflowType: query.workflowType } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(createdAt ? { createdAt } : {}),
  };
}

function currentMonthRange() {
  const now = new Date();
  return {
    from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      .toISOString()
      .slice(0, 10),
    to: now.toISOString().slice(0, 10),
  };
}

export async function getAIOperationsSummary(query = {}) {
  const period = query.from && query.to ? query : currentMonthRange();
  const match = {
    createdAt: createdAtFilter(period.from, period.to),
  };

  const [workflowCounts, usageTotals, providerModelUsage, recentWorkflows] =
    await Promise.all([
      AIWorkflow.aggregate([
        { $match: match },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
      UsageLog.aggregate([
        { $match: { createdAt: match.createdAt } },
        {
          $group: {
            _id: "$currency",
            attempts: { $sum: 1 },
            inputTokens: { $sum: { $ifNull: ["$inputTokens", 0] } },
            outputTokens: { $sum: { $ifNull: ["$outputTokens", 0] } },
            unknownTokenAttempts: {
              $sum: {
                $cond: [
                  {
                    $or: [
                      { $eq: ["$inputTokens", null] },
                      { $eq: ["$outputTokens", null] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            reservedEstimateMinorUnits: {
              $sum: { $ifNull: ["$estimatedCostMinorUnits", 0] },
            },
            usageDerivedCostMinorUnits: {
              $sum: {
                $cond: [
                  { $eq: ["$costSource", "PROVIDER_USAGE"] },
                  { $ifNull: ["$costMinorUnits", 0] },
                  0,
                ],
              },
            },
            boundedEstimateMinorUnits: {
              $sum: {
                $cond: [
                  { $eq: ["$costSource", "BOUNDED_ESTIMATE"] },
                  { $ifNull: ["$costMinorUnits", 0] },
                  0,
                ],
              },
            },
            unavailablePricingAttempts: {
              $sum: {
                $cond: [{ $eq: ["$costSource", "UNAVAILABLE"] }, 1, 0],
              },
            },
          },
        },
      ]),
      UsageLog.aggregate([
        { $match: { createdAt: match.createdAt } },
        {
          $group: {
            _id: {
              provider: "$provider",
              modelIdentifier: "$modelIdentifier",
              currency: "$currency",
            },
            attempts: { $sum: 1 },
            succeeded: {
              $sum: { $cond: [{ $eq: ["$outcome", "SUCCESS"] }, 1, 0] },
            },
            failed: {
              $sum: { $cond: [{ $eq: ["$outcome", "FAILED"] }, 1, 0] },
            },
            blocked: {
              $sum: { $cond: [{ $eq: ["$outcome", "BLOCKED"] }, 1, 0] },
            },
            inputTokens: { $sum: { $ifNull: ["$inputTokens", 0] } },
            outputTokens: { $sum: { $ifNull: ["$outputTokens", 0] } },
            reservedEstimateMinorUnits: {
              $sum: { $ifNull: ["$estimatedCostMinorUnits", 0] },
            },
            usageDerivedCostMinorUnits: {
              $sum: {
                $cond: [
                  { $eq: ["$costSource", "PROVIDER_USAGE"] },
                  { $ifNull: ["$costMinorUnits", 0] },
                  0,
                ],
              },
            },
            boundedEstimateMinorUnits: {
              $sum: {
                $cond: [
                  { $eq: ["$costSource", "BOUNDED_ESTIMATE"] },
                  { $ifNull: ["$costMinorUnits", 0] },
                  0,
                ],
              },
            },
          },
        },
        { $sort: { attempts: -1, "_id.provider": 1, "_id.modelIdentifier": 1 } },
      ]),
      AIWorkflow.find(match)
        .select(
          "workflowType entityType entityId status selectedRoute agreement retryCount budgetDecision errorCode createdAt updatedAt",
        )
        .sort({ createdAt: -1, _id: -1 })
        .limit(10)
        .lean(),
    ]);

  const counts = Object.fromEntries(
    workflowStatuses.map((status) => [status, 0]),
  );
  for (const row of workflowCounts) {
    counts[row._id] = row.count;
  }
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);

  return {
    period: { ...period, timeZone: "UTC" },
    workflows: {
      total,
      succeeded: counts.SUCCEEDED,
      failed: counts.FAILED,
      needsReview: counts.NEEDS_REVIEW,
      budgetBlocked: counts.BUDGET_BLOCKED,
      byStatus: counts,
    },
    usageTotals: usageTotals.map((row) => ({
      currency: row._id,
      attempts: row.attempts,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      unknownTokenAttempts: row.unknownTokenAttempts,
      reservedEstimateMinorUnits: row.reservedEstimateMinorUnits,
      usageDerivedCostMinorUnits: row.usageDerivedCostMinorUnits,
      boundedEstimateMinorUnits: row.boundedEstimateMinorUnits,
      unavailablePricingAttempts: row.unavailablePricingAttempts,
    })),
    providerModelUsage: providerModelUsage.map((row) => ({
      provider: row._id.provider,
      modelIdentifier: row._id.modelIdentifier,
      currency: row._id.currency,
      attempts: row.attempts,
      succeeded: row.succeeded,
      failed: row.failed,
      blocked: row.blocked,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      reservedEstimateMinorUnits: row.reservedEstimateMinorUnits,
      usageDerivedCostMinorUnits: row.usageDerivedCostMinorUnits,
      boundedEstimateMinorUnits: row.boundedEstimateMinorUnits,
    })),
    recentWorkflows: recentWorkflows.map(workflowSummary),
  };
}

export async function listAIWorkflowOperations(query) {
  const filter = dateBoundedMatch(query);
  const [workflows, total] = await Promise.all([
    AIWorkflow.find(filter)
      .select(
        "workflowType entityType entityId status selectedRoute agreement retryCount budgetDecision errorCode createdAt updatedAt",
      )
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    AIWorkflow.countDocuments(filter),
  ]);

  return {
    items: workflows.map(workflowSummary),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.ceil(total / query.limit),
    },
  };
}

export async function getAIWorkflowOperationsDetail(id) {
  const workflow = await AIWorkflow.findById(id)
    .select(
      "workflowType entityType entityId requestId status selectedRoute agreement retryCount budgetDecision errorCode primaryResult verificationResult createdAt updatedAt",
    )
    .lean();

  if (!workflow) {
    throw httpError(404, "AI_WORKFLOW_NOT_FOUND", "The AI workflow was not found.");
  }

  const [attempts, reservations, auditEvents] = await Promise.all([
    UsageLog.find({ workflowId: workflow._id })
      .select(
        "providerAttemptId taskType provider modelIdentifier routeRole attemptNumber outcome inputTokens outputTokens totalTokens usageSource estimatedCostMinorUnits costMinorUnits costSource currency errorCategory httpStatus createdAt",
      )
      .sort({ createdAt: 1, _id: 1 })
      .lean(),
    BudgetReservation.find({ workflowId: workflow._id })
      .select(
        "providerAttemptId taskType provider modelIdentifier routeRole attemptNumber periodKey estimatedCostMinorUnits actualCostMinorUnits committedMinorUnits releasedMinorUnits status reconciliationStatus expiresAt currency createdAt updatedAt",
      )
      .sort({ createdAt: 1, _id: 1 })
      .lean(),
    AuditLog.find({ entityType: "AI_WORKFLOW", entityId: workflow._id })
      .select("actorId actorRole action entityType entityId outcome requestId metadata createdAt")
      .sort({ createdAt: 1, _id: 1 })
      .lean(),
  ]);

  return {
    ...workflowSummary(workflow),
    primaryResultStatus: workflow.primaryResult ? "AVAILABLE" : "NOT_AVAILABLE",
    verificationResultStatus: workflow.verificationResult
      ? "AVAILABLE"
      : "NOT_AVAILABLE",
    providerAttempts: attempts,
    budgetReservations: reservations,
    auditEvents: auditEvents.map(toAuditDto),
  };
}

export async function listAIReservationOperations(query) {
  const filter = {
    ...(query.status ? { status: query.status } : {}),
    ...(createdAtFilter(query.from, query.to)
      ? { createdAt: createdAtFilter(query.from, query.to) }
      : {}),
  };
  const [items, total] = await Promise.all([
    BudgetReservation.find(filter)
      .select(
        "providerAttemptId workflowId taskType provider modelIdentifier routeRole attemptNumber periodKey estimatedCostMinorUnits actualCostMinorUnits committedMinorUnits releasedMinorUnits status reconciliationStatus expiresAt currency createdAt updatedAt",
      )
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    BudgetReservation.countDocuments(filter),
  ]);

  return {
    items,
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.ceil(total / query.limit),
    },
  };
}

export async function getAIRouteOperations() {
  return listTaskRouteSnapshots();
}

export async function listAIWorkflows({ page, limit, workflowType, status }) {
  const filter = {
    ...(workflowType ? { workflowType } : {}),
    ...(status ? { status } : {}),
  };
  const [workflows, total] = await Promise.all([
    AIWorkflow.find(filter)
      .select(
        "workflowType entityType entityId submittedBy requestId promptVersion status selectedRoute inputMetadata primaryResult verificationResult agreement retryCount budgetDecision errorCode createdAt updatedAt",
      )
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    AIWorkflow.countDocuments(filter),
  ]);

  return {
    items: workflows,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  };
}

export async function getAIWorkflowById({ id, user }) {
  const filter =
    user.role === "ADMIN"
      ? { _id: id }
      : { _id: id, submittedBy: user._id };
  const workflow = await AIWorkflow.findOne(filter)
    .select(
      "workflowType entityType entityId submittedBy requestId promptVersion status selectedRoute inputMetadata primaryResult verificationResult agreement retryCount budgetDecision errorCode createdAt updatedAt",
    )
    .lean();

  if (!workflow) {
    throw httpError(404, "AI_WORKFLOW_NOT_FOUND", "The AI workflow was not found.");
  }

  if (user.role !== "ADMIN" && workflow.entityType === "INVOICE") {
    let authorizedInvoice = null;
    if (user.role === "CUSTOMER") {
      authorizedInvoice = await Invoice.exists({
        _id: workflow.entityId,
        customerId: user._id,
      });
    } else if (user.role === "SUPPORT_AGENT") {
      const assignedOrderIds = await Order.distinct("_id", {
        supportAssigneeId: user._id,
      });
      authorizedInvoice = await Invoice.exists({
        _id: workflow.entityId,
        orderId: { $in: assignedOrderIds },
      });
    }

    if (!authorizedInvoice) {
      throw httpError(404, "AI_WORKFLOW_NOT_FOUND", "The AI workflow was not found.");
    }
  }

  return workflow;
}

export async function listAIUsage({
  page,
  limit,
  provider,
  taskType,
  outcome,
  from,
  to,
}) {
  const filter = {
    ...(provider ? { provider } : {}),
    ...(taskType ? { taskType } : {}),
    ...(outcome ? { outcome } : {}),
    ...(createdAtFilter(from, to)
      ? { createdAt: createdAtFilter(from, to) }
      : {}),
  };
  const [items, total, totals] = await Promise.all([
    UsageLog.find(filter)
      .select(
        "workflowId requestId providerAttemptId taskType provider modelIdentifier routeRole attemptNumber outcome inputTokens outputTokens totalTokens usageSource estimatedCostMinorUnits costMinorUnits costSource currency errorCategory httpStatus createdAt",
      )
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    UsageLog.countDocuments(filter),
    UsageLog.aggregate([
      { $match: filter },
      {
        $group: {
          _id: "$currency",
          attempts: { $sum: 1 },
          costMinorUnits: { $sum: { $ifNull: ["$costMinorUnits", 0] } },
          inputTokens: { $sum: { $ifNull: ["$inputTokens", 0] } },
          outputTokens: { $sum: { $ifNull: ["$outputTokens", 0] } },
        },
      },
    ]),
  ]);

  return {
    items,
    totals: totals.map((totalRow) => ({
      currency: totalRow._id,
      attempts: totalRow.attempts,
      costMinorUnits: totalRow.costMinorUnits,
      inputTokens: totalRow.inputTokens,
      outputTokens: totalRow.outputTokens,
    })),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  };
}

export async function getAIBudget() {
  return getBudgetSnapshot();
}
