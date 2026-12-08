import { signAuthToken, type UserRole } from "../../services/auth.service.js";

export function createTestAuthHeader(role: UserRole = "ADMIN"): { authorization: string } {
  const token = signAuthToken({
    id: role === "ADMIN" ? "user-admin" : "user-standard",
    email: role === "ADMIN" ? "admin@leadflow.local" : "user@leadflow.local",
    name: role === "ADMIN" ? "LeadFlow Admin" : "LeadFlow Operator",
    role
  });
  return { authorization: `Bearer ${token}` };
}
