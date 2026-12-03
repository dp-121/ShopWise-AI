import {
  archiveProduct,
  createProduct,
  listProducts,
  toProductDto,
  updateProduct,
} from "../services/product.service.js";

function sendSuccess(request, response, data, status = 200) {
  response.status(status).json({
    success: true,
    data,
    requestId: request.requestId,
  });
}

export async function getProducts(request, response) {
  const result = await listProducts(request.validatedQuery, {
    isAdmin: request.user.role === "ADMIN",
  });
  sendSuccess(request, response, result);
}

export async function postProduct(request, response) {
  const product = await createProduct(request, request.body);
  sendSuccess(request, response, { product: toProductDto(product) }, 201);
}

export async function putProduct(request, response) {
  const product = await updateProduct(
    request,
    request.validatedParams.id,
    request.body,
  );
  sendSuccess(request, response, { product: toProductDto(product) });
}

export async function deleteProduct(request, response) {
  const product = await archiveProduct(request, request.validatedParams.id);
  sendSuccess(request, response, { product: toProductDto(product) });
}
