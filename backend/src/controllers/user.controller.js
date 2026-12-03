import { getUserProfile, listCustomers } from "../services/user.service.js";

function sendSuccess(request, response, data) {
  response.status(200).json({
    success: true,
    data,
    requestId: request.requestId,
  });
}

export async function getCustomers(request, response) {
  const result = await listCustomers(request.validatedQuery);
  sendSuccess(request, response, result);
}

export async function getUser(request, response) {
  const user = await getUserProfile(request.validatedParams.id, request.user);
  sendSuccess(request, response, { user });
}
