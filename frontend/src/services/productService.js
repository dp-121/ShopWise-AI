import apiClient from "./apiClient.js";

export async function listProducts(params) {
  const response = await apiClient.get("/products", { params });
  return response.data.data;
}

export async function createProduct(product) {
  const response = await apiClient.post("/products", product);
  return response.data.data.product;
}

export async function updateProduct(id, product) {
  const response = await apiClient.put(`/products/${id}`, product);
  return response.data.data.product;
}

export async function archiveProduct(id) {
  const response = await apiClient.delete(`/products/${id}`);
  return response.data.data.product;
}
