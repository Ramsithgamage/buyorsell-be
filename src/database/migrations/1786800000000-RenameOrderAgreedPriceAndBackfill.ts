import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Renames `orders.agreed_price` to `orders.price` and backfills existing
 * direct (non-bid) orders with `advertisements.price * orders.quantity`.
 */
export class RenameOrderAgreedPriceAndBackfill1786800000000
  implements MigrationInterface
{
  name = 'RenameOrderAgreedPriceAndBackfill1786800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`orders\`
      CHANGE COLUMN \`agreed_price\` \`price\` DECIMAL(12,2) NULL
    `);

    await queryRunner.query(`
      UPDATE \`orders\` o
      INNER JOIN \`advertisements\` a ON a.\`id\` = o.\`ad_id\`
      SET o.\`price\` = a.\`price\` * o.\`quantity\`
      WHERE o.\`price\` IS NULL AND a.\`price\` IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE \`orders\`
      SET \`price\` = NULL
      WHERE \`bid_id\` IS NULL
    `);

    await queryRunner.query(`
      ALTER TABLE \`orders\`
      CHANGE COLUMN \`price\` \`agreed_price\` DECIMAL(12,2) NULL
    `);
  }
}
