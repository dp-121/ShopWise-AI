import apiClient from "./apiClient.js";

export async function uploadInvoice(file, fields, onUploadProgress) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    if (value) {
      form.append(name, value);
    }
  }
  form.append("file", file);

  const response = await apiClient.post("/invoices", form, {
    onUploadProgress: (event) => {
      if (event.total) {
        onUploadProgress?.(Math.round((event.loaded / event.total) * 100));
      }
    },
  });
  return response.data.data.invoice;
}

export async function listInvoices(params) {
  const response = await apiClient.get("/invoices", { params });
  return response.data.data;
}

export async function getInvoice(id) {
  const response = await apiClient.get(`/invoices/${id}`);
  return response.data.data.invoice;
}

export async function associateInvoiceOrder(id, orderId) {
  const response = await apiClient.patch(`/invoices/${id}/order`, { orderId });
  return response.data.data.invoice;
}

export async function analyzeInvoice(id) {
  const response = await apiClient.post(`/invoices/${id}/analyze`);
  return response.data.data;
}
