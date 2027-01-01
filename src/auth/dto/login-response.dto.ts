import { ApiProperty } from '@nestjs/swagger';
import { UserResponseDto } from '../../users/dto/user-response.dto';

export class LoginResponseDto {
  @ApiProperty({
    type: UserResponseDto,
    description: 'Authenticated user profile details',
  })
  user!: UserResponseDto;

  @ApiProperty({
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
    description: 'JWT Access Token valid for 24 hours',
  })
  accessToken!: string;

  @ApiProperty({
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
    description: 'JWT Refresh Token valid for 7 days',
  })
  refreshToken!: string;

  @ApiProperty({
    required: false,
    example: { merged: 2, skipped: [{ adId: 9, reason: 'OWN_AD' }] },
    description:
      'Present when a guest cart was merged into the buyer cart at login. Lines skipped: OWN_AD or CART_FULL.',
  })
  cartMerge?: {
    merged: number;
    skipped: { adId: number; reason: 'OWN_AD' | 'CART_FULL' }[];
  };
}
