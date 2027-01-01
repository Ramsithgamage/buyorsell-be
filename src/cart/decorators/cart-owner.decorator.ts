import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { toCartOwner } from '../cart-owner';

/** Resolves the cart owner (guest or user) from the validated token payload. */
export const CartOwner = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) =>
    toCartOwner(ctx.switchToHttp().getRequest().user),
);
