import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { UserRole } from '../../common/enums/user-role.enum';
import type { JwtPayload } from '../../auth/interfaces/jwt-payload.interface';

/**
 * Accepts either a guest token ('jwt-guest') or a USER access token ('jwt').
 * Passport tries the strategies in order; the secrets differ, so each token
 * only validates against its own strategy. Vendors and admins get 403.
 * Other guards on the same routes are not needed: the cart is private to
 * whoever holds the token.
 */
@Injectable()
export class CartOwnerGuard extends AuthGuard(['jwt', 'jwt-guest']) {
  handleRequest<TUser = JwtPayload>(
    err: any,
    user: any,
    _info: any,
    _context: ExecutionContext,
  ): TUser {
    if (err || !user) {
      throw err || new UnauthorizedException('Invalid or missing token');
    }
    const payload = user as JwtPayload;
    if (payload.type === 'access' && payload.role !== UserRole.USER) {
      throw new ForbiddenException('Only buyers can use the cart.');
    }
    return user;
  }
}
