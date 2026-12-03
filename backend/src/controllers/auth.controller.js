import {
  loginUser,
  registerCustomer,
  toSafeUser,
} from "../services/auth.service.js";

export async function register(request, response) {
  const result = await registerCustomer(request.body);
  response.status(201).json({ success: true, data: result });
}

export async function login(request, response) {
  const result = await loginUser(request.body);
  response.status(200).json({ success: true, data: result });
}

export function currentUser(request, response) {
  response.status(200).json({
    success: true,
    data: { user: toSafeUser(request.user) },
  });
}

export function logout(_request, response) {
  response.status(200).json({
    success: true,
    data: { message: "Signed out. Remove the access token from the client." },
  });
}
