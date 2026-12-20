import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds seller-configurable bid gap (`min_increment`) to `ad_biddings`,
 * defaulting to 1.00.
 */
export class AddBiddingMinIncrement1786700000000 implements MigrationInterface {
  name = 'AddBiddingMinIncrement1786700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`ad_biddings\`
      ADD COLUMN \`min_increment\` DECIMAL(12,2) NOT NULL DEFAULT 1.00
      AFTER \`min_price\`
    `);

    // Ensure any pre-existing rows with min_price < 1.00 remain consistent.
    await queryRunner.query(`
      UPDATE \`ad_biddings\`
      SET \`min_increment\` = \`min_price\`
      WHERE \`min_price\` IS NOT NULL AND \`min_price\` < 1.00
    `);

    await queryRunner.query(`
      ALTER TABLE \`ad_biddings\`
      ADD CONSTRAINT \`chk_ad_biddings_min_increment\`
      CHECK (\`min_increment\` > 0)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`ad_biddings\`
      DROP CHECK \`chk_ad_biddings_min_increment\`
    `);

    await queryRunner.query(`
      ALTER TABLE \`ad_biddings\`
      DROP COLUMN \`min_increment\`
    `);
  }
}
