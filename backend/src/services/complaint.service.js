import Complaint from "../models/Complaint.js";
import Order from "../models/Order.js";
import User from "../models/User.js";
import { appendAuditEvent } from "./audit.service.js";
import { httpError } from "../utils/httpError.js";
import { withMongoTransaction } from "../utils/mongoTransactions.js";
import { listComplaintClassifications } from "./ai/complaintClassification.service.js";

const COMPLAINT_TRANSITIONS = Object.freeze({
  OPEN: ["IN_PROGRESS", "RESOLVED"],
  IN_PROGRESS: ["OPEN", "RESOLVED"],
  RESOLVED: ["IN_PROGRESS", "CLOSED"],
  CLOSED: [],
});

export function toComplaintDto(complaint) {
  return {
    id: complaint._id.toString(),
    customerId: complaint.customerId.toString(),
    orderId: complaint.orderId?.toString() || null,
    title: complaint.title,
    description: complaint.description,
    category: complaint.category,
    severity: complaint.severity,
    status: complaint.status,
    assigneeId: complaint.assigneeId?.toString() || null,
    resolutionSummary: complaint.resolutionSummary,
    createdAt: complaint.createdAt,
    updatedAt: complaint.updatedAt,
  };
}

function getComplaintScope(user) {
  if (user.role === "ADMIN") {
    return {};
  }
  if (user.role === "SUPPORT_AGENT") {
    return { assigneeId: user._id };
  }
  return { customerId: user._id };
}

function buildSort(query) {
  return { [query.sortBy]: query.sortOrder === "asc" ? 1 : -1 };
}

function complaintAuditSummary(complaint) {
  return {
    status: complaint.status,
    category: complaint.category,
    severity: complaint.severity,
    hasOrder: Boolean(complaint.orderId),
    assigned: Boolean(complaint.assigneeId),
  };
}

async function validateAssignee(assigneeId) {
  if (!assigneeId) {
    return null;
  }
  const supportAgent = await User.exists({
    _id: assigneeId,
    role: "SUPPORT_AGENT",
    isActive: true,
  });
  if (!supportAgent) {
    throw httpError(400, "INVALID_SUPPORT_ASSIGNEE", "The support assignee is invalid.");
  }
  return assigneeId;
}

export async function listComplaints(query, user) {
  const filter = { ...getComplaintScope(user) };
  if (query.status) {
    filter.status = query.status;
  }
  if (query.category) {
    filter.category = query.category;
  }
  if (query.orderId) {
    filter.orderId = query.orderId;
  }

  const skip = (query.page - 1) * query.limit;
  const [complaints, total] = await Promise.all([
    Complaint.find(filter)
      .sort(buildSort(query))
      .skip(skip)
      .limit(query.limit)
      .lean(),
    Complaint.countDocuments(filter),
  ]);
  return {
    items: complaints.map(toComplaintDto),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.ceil(total / query.limit),
    },
  };
}

export async function getComplaint(id, user) {
  const complaint = await Complaint.findOne({
    _id: id,
    ...getComplaintScope(user),
  }).lean();
  if (!complaint) {
    throw httpError(404, "COMPLAINT_NOT_FOUND", "The requested complaint was not found.");
  }
  const result = toComplaintDto(complaint);
  if (user.role !== "CUSTOMER") {
    result.aiClassifications = await listComplaintClassifications(complaint);
  }
  return result;
}

export async function createComplaint(request, input) {
  const isCustomer = request.user.role === "CUSTOMER";
  if (isCustomer && (input.customerId || input.assigneeId)) {
    throw httpError(
      400,
      "PROTECTED_FIELD",
      "Customers cannot set complaint ownership or assignment fields.",
    );
  }

  const customerId = isCustomer ? request.user._id : input.customerId;
  if (!customerId) {
    throw httpError(400, "CUSTOMER_REQUIRED", "A customerId is required for staff-submitted complaints.");
  }

  const customer = await User.exists({
    _id: customerId,
    role: "CUSTOMER",
    isActive: true,
  });
  if (!customer) {
    throw httpError(404, "CUSTOMER_NOT_FOUND", "The requested customer was not found.");
  }

  if (input.orderId) {
    const order = await Order.exists({
      _id: input.orderId,
      customerId,
    });
    if (!order) {
      throw httpError(404, "ORDER_NOT_FOUND", "The requested order was not found.");
    }
  }

  let assigneeId = null;
  if (request.user.role === "SUPPORT_AGENT") {
    if (input.assigneeId) {
      throw httpError(403, "FORBIDDEN", "Only an ADMIN may assign a complaint.");
    }
    assigneeId = request.user._id;
  } else if (request.user.role === "ADMIN" && input.assigneeId) {
    assigneeId = await validateAssignee(input.assigneeId);
  }

  return withMongoTransaction(async (session) => {
    const [complaint] = await Complaint.create(
      [
        {
          customerId,
          orderId: input.orderId || null,
          title: input.title,
          description: input.description,
          category: input.category,
          severity: input.severity,
          status: "OPEN",
          missingFields: [],
          assigneeId,
          aiWorkflowIds: [],
          resolutionSummary: "",
        },
      ],
      session ? { session } : {},
    );
    await appendAuditEvent({
      request,
      action: "COMPLAINT_CREATED",
      entityType: "COMPLAINT",
      entityId: complaint._id,
      afterSummary: complaintAuditSummary(complaint),
      session,
    });
    return complaint;
  });
}

export async function updateComplaintStatus(request, id, changes) {
  if (request.user.role === "SUPPORT_AGENT" && Object.hasOwn(changes, "assigneeId")) {
    throw httpError(403, "FORBIDDEN", "Only an ADMIN may change complaint assignment.");
  }

  return withMongoTransaction(async (session) => {
    const filter = {
      _id: id,
      ...(request.user.role === "SUPPORT_AGENT" ? { assigneeId: request.user._id } : {}),
    };
    const current = await Complaint.findOne(filter).session(session);
    if (!current) {
      throw httpError(404, "COMPLAINT_NOT_FOUND", "The requested complaint was not found.");
    }

    const statusChanged = changes.status !== current.status;
    const assignmentChanged =
      Object.hasOwn(changes, "assigneeId") &&
      (changes.assigneeId || "").toString() !== (current.assigneeId || "").toString();
    const resolutionChanged = Object.hasOwn(changes, "resolutionSummary");

    if (
      statusChanged &&
      !COMPLAINT_TRANSITIONS[current.status].includes(changes.status)
    ) {
      throw httpError(
        409,
        "INVALID_COMPLAINT_TRANSITION",
        `A complaint cannot transition from ${current.status} to ${changes.status}.`,
      );
    }
    if (!statusChanged && !assignmentChanged && !resolutionChanged) {
      throw httpError(400, "NO_CHANGES", "At least one complaint field must change.");
    }

    const update = {};
    if (statusChanged) {
      update.status = changes.status;
    }
    if (resolutionChanged) {
      update.resolutionSummary = changes.resolutionSummary;
    }
    if (Object.hasOwn(changes, "assigneeId")) {
      update.assigneeId = await validateAssignee(changes.assigneeId);
    }

    const updated = await Complaint.findOneAndUpdate(
      { ...filter, status: current.status },
      { $set: update },
      { new: true, runValidators: true, session },
    );
    if (!updated) {
      throw httpError(409, "COMPLAINT_STATE_CONFLICT", "The complaint changed before the update completed.");
    }

    await appendAuditEvent({
      request,
      action: "COMPLAINT_UPDATED",
      entityType: "COMPLAINT",
      entityId: updated._id,
      beforeSummary: complaintAuditSummary(current),
      afterSummary: complaintAuditSummary(updated),
      session,
    });
    return updated;
  });
}
