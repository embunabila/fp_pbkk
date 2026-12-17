import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import type { Role } from '@prisma/client';
import { ROLES_KEY } from './decorators';
import type { AuthUser } from './types';

// 401 kalau token tidak ada, salah, atau kedaluwarsa.
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {}

// 403 kalau role tidak sesuai @Roles(...). Selalu dipasang setelah JwtAuthGuard.
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!roles || roles.length === 0) return true;

    const user = ctx.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    if (!user || !roles.includes(user.role)) {
      throw new ForbiddenException('Akses ditolak');
    }
    return true;
  }
}