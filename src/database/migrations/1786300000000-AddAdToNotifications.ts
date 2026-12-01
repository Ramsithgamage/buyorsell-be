import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAdToNotifications1786300000000 implements MigrationInterface {
  name = 'AddAdToNotifications1786300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Columns
    await queryRunner.query(`
      ALTER TABLE \`notifications\`
        ADD COLUMN \`ad_id\`   INT          NULL,
        ADD COLUMN \`ad_slug\` VARCHAR(300) NULL
    `);

    // 2. Foreign key
    await queryRunner.query(`
      ALTER TABLE \`notifications\`
      ADD CONSTRAINT \`fk_notifications_ad\`
      FOREIGN KEY (\`ad_id\`) REFERENCES \`advertisements\`(\`id\`)
      ON DELETE SET NULL ON UPDATE NO ACTION
    `);

    // 3. Backfill from live advertisements (via the linked order)
    await queryRunner.query(`
      UPDATE \`notifications\` n
      JOIN \`orders\` o ON o.\`id\` = n.\`order_id\`
      JOIN \`advertisements\` a ON a.\`id\` = o.\`ad_id\`
      SET n.\`ad_id\` = a.\`id\`, n.\`ad_slug\` = a.\`slug\`
    `);

    // 4. Backfill slug only for already-deleted ads (archived copies).
    //    ad_id stays NULL since the advertisement row no longer exists.
    await queryRunner.query(`
      UPDATE \`notifications\` n
      JOIN \`orders\` o ON o.\`id\` = n.\`order_id\`
      JOIN \`advertisement_archives\` arc ON arc.\`id\` = o.\`ad_id\`
      SET n.\`ad_slug\` = arc.\`slug\`
      WHERE n.\`ad_slug\` IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`notifications\` DROP FOREIGN KEY \`fk_notifications_ad\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`notifications\` DROP COLUMN \`ad_slug\`, DROP COLUMN \`ad_id\``,
    );
  }
}
