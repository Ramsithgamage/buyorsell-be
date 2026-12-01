import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { OrdersController } from './orders.controller';
import { RolesGuard } from '../auth/guards/roles.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import { UserRole } from '../common/enums/user-role.enum';
import { ApprovalStatus } from '../common/enums/approval-status.enum';

describe('OrdersController – POST /orders role restriction', () => {
  const handler = OrdersController.prototype.create;

  it('requires the USER role on create()', () => {
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([UserRole.USER]);
  });

  it('applies JwtAuthGuard and RolesGuard on create()', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, handler);
    expect(guards).toEqual([JwtAuthGuard, RolesGuard]);
  });

  describe('RolesGuard evaluated against create()', () => {
    const guard = new RolesGuard(new Reflector());

    const contextFor = (user: object): ExecutionContext =>
      ({
        getHandler: () => handler,
        getClass: () => OrdersController,
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      }) as unknown as ExecutionContext;

    it('allows USER', () => {
      expect(
        guard.canActivate(contextFor({ sub: 1, role: UserRole.USER })),
      ).toBe(true);
    });

    it.each([UserRole.VENDOR, UserRole.ADMIN])('rejects %s', (role) => {
      expect(() =>
        guard.canActivate(
          contextFor({ sub: 2, role, approvalStatus: ApprovalStatus.APPROVED }),
        ),
      ).toThrow(ForbiddenException);
    });
  });
});
