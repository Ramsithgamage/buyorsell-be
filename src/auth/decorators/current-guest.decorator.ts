import { createParamDecorator, ExecutionContext } from '@nestjs/common';

/**
 * Guest id of the guest token validated by GuestTokenGuard
 * (which stores the payload on `request.guest`).
 */
export const CurrentGuestId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined =>
    ctx.switchToHttp().getRequest().guest?.guestId,
);
