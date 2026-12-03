import {
  getAdminDashboard,
  getRoleDashboard,
} from "../services/dashboard.service.js";

function sendSuccess(request, response, data) {
  response.status(200).json({
    success: true,
    data,
    requestId: request.requestId,
  });
}

export async function getDashboard(request, response) {
  sendSuccess(request, response, await getAdminDashboard());
}

export async function getMyDashboard(request, response) {
  sendSuccess(request, response, await getRoleDashboard(request.user));
}
