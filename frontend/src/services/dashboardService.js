import apiClient from "./apiClient.js";

export async function getDashboard(isAdmin) {
  const response = await apiClient.get(isAdmin ? "/dashboard" : "/dashboard/me");
  const dashboard = response.data?.data;
  if (!dashboard || typeof dashboard !== "object") {
    throw new Error("The dashboard response was not in the expected format.");
  }
  if (
    !Number.isInteger(dashboard.totalOrders) ||
    !Number.isInteger(dashboard.totalComplaints)
  ) {
    throw new Error("The dashboard response did not include valid totals.");
  }
  return {
    ...dashboard,
    ordersByStatus:
      dashboard.ordersByStatus && typeof dashboard.ordersByStatus === "object"
        ? dashboard.ordersByStatus
        : {},
    complaintsByStatus:
      dashboard.complaintsByStatus && typeof dashboard.complaintsByStatus === "object"
        ? dashboard.complaintsByStatus
        : {},
    recentActivity: Array.isArray(dashboard.recentActivity)
      ? dashboard.recentActivity
      : [],
  };
}
