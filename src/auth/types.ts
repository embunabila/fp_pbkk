import type { Role } from '@prisma/client';

export interface JwtPayload {
  sub: string;
  email: string;
  role: Role;
}

// Bentuk req.user setelah lolos JwtAuthGuard.
export interface AuthUser {
  id: string;
  email: string;
  role: Role;
}