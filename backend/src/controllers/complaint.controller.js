import {
  createComplaint,
  getComplaint,
  listComplaints,
  toComplaintDto,
  updateComplaintStatus,
} from "../services/complaint.service.js";
import { classifyComplaint } from "../services/ai/complaintClassification.service.js";

function sendSuccess(request, response, data, status = 200) {
  response.status(status).json({
    success: true,
    data,
    requestId: request.requestId,
  });
}

export async function getComplaints(request, response) {
  const result = await listComplaints(request.validatedQuery, request.user);
  sendSuccess(request, response, result);
}

export async function getComplaintById(request, response) {
  const complaint = await getComplaint(request.validatedParams.id, request.user);
  sendSuccess(request, response, { complaint });
}

export async function postComplaint(request, response) {
  const complaint = await createComplaint(request, request.body);
  sendSuccess(request, response, { complaint: toComplaintDto(complaint) }, 201);
}

export async function patchComplaintStatus(request, response) {
  const complaint = await updateComplaintStatus(
    request,
    request.validatedParams.id,
    request.body,
  );
  sendSuccess(request, response, { complaint: toComplaintDto(complaint) });
}

export async function postComplaintClassification(request, response) {
  const result = await classifyComplaint(
    request,
    request.validatedParams.id,
  );
  sendSuccess(request, response, {
    workflowId: result.workflowId,
    status: result.status,
    classification: result.result,
    verification: result.verificationResult,
    agreement: result.agreement,
    errorCode: result.errorCode,
  });
}
