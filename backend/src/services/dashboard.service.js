import AuditLog from "../models/AuditLog.js";
import Complaint from "../models/Complaint.js";
import Order from "../models/Order.js";
import Product from "../models/Product.js";
import User from "../models/User.js";
import { COMPLAINT_STATUSES, ORDER_STATUSES } from "../constants/businessEnums.js";

async function groupCounts(model, match = {}) {
  const grouped = await model.aggregate([
    { $match: match },
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);
  return grouped.reduce((counts, row) => {
    counts[row._id] = row.count;
    return counts;
  }, {});
}

function completeStatusCounts(statuses, counts) {
  return Object.fromEntries(statuses.map((status) => [status, counts[status] || 0]));
}

export async function getAdminDashboard() {
  const [
    totalCustomers,
    totalProducts,
    activeProducts,
    totalOrders,
    orderStatusCounts,
    totalComplaints,
    complaintStatusCounts,
    recentAudit,
  ] = await Promise.all([
    User.countDocuments({ role: "CUSTOMER" }),
    Product.countDocuments({}),
    Product.countDocuments({ status: "ACTIVE" }),
    Order.countDocuments({}),
    groupCounts(Order),
    Complaint.countDocuments({}),
    groupCounts(Complaint),
    AuditLog.find({})
      .select("action entityType entityId outcome actorRole createdAt")
      .sort({ createdAt: -1 })
      .limit(10)
      .lean(),
  ]);

  return {
    totalCustomers,
    totalProducts,
    activeProducts,
    totalOrders,
    ordersByStatus: completeStatusCounts(ORDER_STATUSES, orderStatusCounts),
    totalComplaints,
    complaintsByStatus: completeStatusCounts(COMPLAINT_STATUSES, complaintStatusCounts),
    recentActivity: recentAudit.map((event) => ({
      id: event._id.toString(),
      action: event.action,
      entityType: event.entityType,
      entityId: event.entityId.toString(),
      outcome: event.outcome,
      actorRole: event.actorRole,
      createdAt: event.createdAt,
    })),
  };
}

export async function getRoleDashboard(user) {
  const orderScope =
    user.role === "SUPPORT_AGENT"
      ? { supportAssigneeId: user._id }
      : { customerId: user._id };
  const complaintScope =
    user.role === "SUPPORT_AGENT"
      ? { assigneeId: user._id }
      : { customerId: user._id };
  const [totalOrders, ordersByStatus, totalComplaints, complaintsByStatus] =
    await Promise.all([
      Order.countDocuments(orderScope),
      groupCounts(Order, orderScope),
      Complaint.countDocuments(complaintScope),
      groupCounts(Complaint, complaintScope),
    ]);

  return {
    totalOrders,
    ordersByStatus: completeStatusCounts(ORDER_STATUSES, ordersByStatus),
    totalComplaints,
    complaintsByStatus: completeStatusCounts(COMPLAINT_STATUSES, complaintsByStatus),
  };
}
