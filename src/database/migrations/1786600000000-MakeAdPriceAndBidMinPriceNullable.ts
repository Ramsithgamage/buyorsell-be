import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Allows leaving listing `price` and bidding `min_price` empty (NULL) on
 * bid-enabled advertisements.
 */
export class MakeAdPriceAndBidMinPriceNullable1786600000000
  implements MigrationInterface
{
  name = 'MakeAdPriceAndBidMinPriceNullable1786600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`advertisements\`
      MODIFY COLUMN \`price\` DECIMAL(10,2) NULL
    `);

    await queryRunner.query(`
      ALTER TABLE \`advertisement_archives\`
      MODIFY COLUMN \`price\` DECIMAL(10,2) NULL
    `);

    await queryRunner.query(`
      ALTER TABLE \`ad_biddings\`
      DROP CHECK \`chk_ad_biddings_min_price\`
    `);

    await queryRunner.query(`
      ALTER TABLE \`ad_biddings\`
      MODIFY COLUMN \`min_price\` DECIMAL(12,2) NULL
    `);

    await queryRunner.query(`
      ALTER TABLE \`ad_biddings\`
      ADD CONSTRAINT \`chk_ad_biddings_min_price\`
      CHECK (\`min_price\` IS NULL OR \`min_price\` > 0)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE \`ad_biddings\` SET \`min_price\` = 0.01 WHERE \`min_price\` IS NULL
    `);
    await queryRunner.query(`
      ALTER TABLE \`ad_biddings\`
      DROP CHECK \`chk_ad_biddings_min_price\`
    `);
    await queryRunner.query(`
      ALTER TABLE \`ad_biddings\`
      MODIFY COLUMN \`min_price\` DECIMAL(12,2) NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE \`ad_biddings\`
      ADD CONSTRAINT \`chk_ad_biddings_min_price\`
      CHECK (\`min_price\` > 0)
    `);

    await queryRunner.query(`
      UPDATE \`advertisement_archives\` SET \`price\` = 0.01 WHERE \`price\` IS NULL
    `);
    await queryRunner.query(`
      ALTER TABLE \`advertisement_archives\`
      MODIFY COLUMN \`price\` DECIMAL(10,2) NOT NULL
    `);

    await queryRunner.query(`
      UPDATE \`advertisements\` SET \`price\` = 0.01 WHERE \`price\` IS NULL
    `);
    await queryRunner.query(`
      ALTER TABLE \`advertisements\`
      MODIFY COLUMN \`price\` DECIMAL(10,2) NOT NULL
    `);
  }
}
