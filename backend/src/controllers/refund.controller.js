import {
  approveAndExecuteRefund,
  createRefundRequest,
  evaluateRefundRequest,
  getRefundRequest,
  listRefundRequests,
  rejectRefundRequest,
} from "../services/refund/refund.service.js";

function sendSuccess(request, response, data, status = 200) {
  response.status(status).json({
    success: true,
    data,
    requestId: request.requestId,
  });
}

export async function postRefundRequest(request, response) {
  const result = await createRefundRequest(request, request.body);
  sendSuccess(request, response, result, result.reused ? 200 : 201);
}

export async function postRefundEvaluation(request, response) {
  const refundRequest = await evaluateRefundRequest(
    request,
    request.validatedParams.id,
  );
  sendSuccess(request, response, { refundRequest });
}

export async function getRefunds(request, response) {
  const result = await listRefundRequests(
    request.validatedQuery,
    request,
  );
  sendSuccess(request, response, result);
}

export async function getRefundById(request, response) {
  const refundRequest = await getRefundRequest(
    request,
    request.validatedParams.id,
  );
  sendSuccess(request, response, { refundRequest });
}

export async function postRefundApproval(request, response) {
  const result = await approveAndExecuteRefund(
    request,
    request.validatedParams.id,
    request.body,
  );
  sendSuccess(request, response, result, result.reused ? 200 : 201);
}

export async function postRefundRejection(request, response) {
  const refundRequest = await rejectRefundRequest(
    request,
    request.validatedParams.id,
    request.body,
  );
  sendSuccess(request, response, { refundRequest });
}
