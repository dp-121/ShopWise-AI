export function getApiErrorMessage(error, fallback) {
  return error.response?.data?.error?.message || fallback;
}
