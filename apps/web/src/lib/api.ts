import axios from "axios";

const baseURL = import.meta.env.VITE_API_URL || "http://localhost:4000/api/v1";

export const AUTH_TOKEN_KEY = "leadflow_auth_token";
export const AUTH_USER_KEY = "leadflow_auth_user";

export interface AuthUserSession {
  id: string;
  email: string;
  name: string;
  role: "ADMIN" | "USER";
}

export function getStoredAuthUser(): AuthUserSession | null {
  try {
    const raw = localStorage.getItem(AUTH_USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUserSession) : null;
  } catch {
    return null;
  }
}

export function setAuthSession(token: string, user: AuthUserSession): void {
  try {
    localStorage.setItem(AUTH_TOKEN_KEY, token);
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
  } catch {
    // Ignore storage errors
  }
}

export function clearAuthSession(): void {
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(AUTH_USER_KEY);
  } catch {
    // Ignore storage errors
  }
}

export const api = axios.create({
  baseURL,
  timeout: 15000,
  headers: {
    "Content-Type": "application/json"
  }
});

api.interceptors.request.use((config) => {
  try {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // Ignore storage errors
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error?.response?.status === 401) {
      clearAuthSession();
      window.dispatchEvent(new CustomEvent("leadflow:auth-required"));
    }
    return Promise.reject(error);
  }
);

export interface BusinessRecord {
  id: string;
  name: string;
  category: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  source: "OPENSTREETMAP" | "OVERPASS" | "CSV_IMPORT";
  sourceId: string;
  hasWebsite: boolean;
  leadScore: number;
  dataQualityScore?: number;
  createdAt: string;
}

export interface DiscoverySearchRecord {
  id: string;
  placeName: string;
  displayName: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  status:
    | "PENDING"
    | "GEOCODING"
    | "DISCOVERING"
    | "CLEANING"
    | "DEDUPLICATING"
    | "SCORING"
    | "SAVING"
    | "PAUSED"
    | "COMPLETED"
    | "FAILED"
    | "CANCELLED";
  progress: number;
  stageMessage: string | null;
  totalFound: number;
  newSaved: number;
  duplicatesSkipped: number;
  withoutWebsiteCount: number;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface CategorySummary {
  id: string;
  slug: string;
  name: string;
  totalBusinesses: number;
  withoutWebsite: number;
  averageLeadScore: number;
  averageDataQualityScore?: number;
  eligibleRecipients?: number;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  service: string;
  version: string;
  timestamp: string;
  dependencies: {
    database: "connected" | "disconnected";
    redis: "connected" | "disconnected";
  };
}
