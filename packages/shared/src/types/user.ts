/**
 * User - database user record
 */
export interface User {
  id: string;
  email: string;
  displayName: string;
  passwordHash: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * User Profile - public profile
 */
export interface UserProfile {
  id: string;
  displayName: string;
  createdAt: Date;
}

/**
 * Auth User - authenticated user context
 */
export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
}

/**
 * Register Input
 */
export interface RegisterInput {
  email: string;
  password: string;
  displayName: string;
}

/**
 * Login Input
 */
export interface LoginInput {
  email: string;
  password: string;
}

/**
 * Auth Response
 */
export interface AuthResponse {
  success: boolean;
  token?: string;
  user?: AuthUser;
  error?: string;
}

/**
 * JWT Payload
 */
export interface JwtPayload {
  sub: string; // User ID
  email: string;
  displayName: string;
  iat: number;
  exp: number;
}
