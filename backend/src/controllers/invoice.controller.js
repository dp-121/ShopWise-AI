import {
  associateInvoiceOrder,
  createInvoiceUpload,
  getInvoice,
  listInvoices,
} from "../services/invoice/invoice.service.js";
import {
  analyzeInvoice,
  listInvoiceExtractions,
} from "../services/ai/invoiceExtraction.service.js";

function sendSuccess(request, response, data, status = 200) {
  response.status(status).json({
    success: true,
    data,
    requestId: request.requestId,
  });
}

export async function postInvoice(request, response) {
  const invoice = await createInvoiceUpload(request);
  sendSuccess(request, response, { invoice }, 201);
}

export async function getInvoices(request, response) {
  const result = await listInvoices(request.validatedQuery, request.user);
  sendSuccess(request, response, result);
}

export async function getInvoiceById(request, response) {
  const invoice = await getInvoice(request.validatedParams.id, request.user);
  const extractions = await listInvoiceExtractions(
    request.validatedParams.id,
    request.user,
  );
  sendSuccess(request, response, { invoice: { ...invoice, extractions } });
}

export async function postInvoiceAnalysis(request, response) {
  const result = await analyzeInvoice(
    request,
    request.validatedParams.id,
  );
  sendSuccess(request, response, result);
}

export async function patchInvoiceOrder(request, response) {
  const invoice = await associateInvoiceOrder(
    request,
    request.validatedParams.id,
    request.body.orderId,
  );
  sendSuccess(request, response, { invoice });
}
