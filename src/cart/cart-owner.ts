import { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

/** Who owns the cart for the current request. */
export type CartOwnerRef =
  | { kind: 'user'; userId: number }
  | { kind: 'guest'; guestId: string };

export function toCartOwner(payload: JwtPayload): CartOwnerRef {
  if (payload.type === 'guest' && payload.guestId) {
    return { kind: 'guest', guestId: payload.guestId };
  }
  return { kind: 'user', userId: payload.sub! };
}
