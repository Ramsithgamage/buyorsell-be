import { MigrationInterface, QueryRunner } from 'typeorm';

/** Adds BID_WITHDRAWN (seller is told when a bidder withdraws). */
export class AddBidWithdrawnNotificationType1786500000000
  implements MigrationInterface
{
  name = 'AddBidWithdrawnNotificationType1786500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`notifications\`
      MODIFY COLUMN \`type\` ENUM(
        'ORDER_PLACED','ORDER_SHIPPED','ORDER_CANCELLED','ORDER_DELIVERED',
        'BID_PLACED','BID_OUTBID','BID_ACCEPTED','BID_REJECTED','BID_ENDED','BID_EXPIRED',
        'BID_WITHDRAWN'
      ) NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM \`notifications\` WHERE \`type\` = 'BID_WITHDRAWN'
    `);
    await queryRunner.query(`
      ALTER TABLE \`notifications\`
      MODIFY COLUMN \`type\` ENUM(
        'ORDER_PLACED','ORDER_SHIPPED','ORDER_CANCELLED','ORDER_DELIVERED',
        'BID_PLACED','BID_OUTBID','BID_ACCEPTED','BID_REJECTED','BID_ENDED','BID_EXPIRED'
      ) NOT NULL
    `);
  }
}
