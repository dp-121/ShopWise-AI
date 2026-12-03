import {
  createOrder,
  getOrder,
  listOrders,
  toOrderDto,
  updateOrderStatus,
} from "../services/order.service.js";

function sendSuccess(request, response, data, status = 200) {
  response.status(status).json({
    success: true,
    data,
    requestId: request.requestId,
  });
}

export async function getOrders(request, response) {
  const result = await listOrders(request.validatedQuery, request.user);
  sendSuccess(request, response, result);
}

export async function getOrderById(request, response) {
  const order = await getOrder(request.validatedParams.id, request.user);
  sendSuccess(request, response, { order });
}

export async function postOrder(request, response) {
  const result = await createOrder(request, request.body);
  sendSuccess(
    request,
    response,
    { order: toOrderDto(result.order), reused: result.reused },
    result.reused ? 200 : 201,
  );
}

export async function patchOrderStatus(request, response) {
  const order = await updateOrderStatus(
    request,
    request.validatedParams.id,
    request.body.status,
  );
  sendSuccess(request, response, { order: toOrderDto(order) });
}
