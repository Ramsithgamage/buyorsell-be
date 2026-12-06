import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddBiddingSystem1786400000000 implements MigrationInterface {
  name = 'AddBiddingSystem1786400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. ad_biddings (bids FKs are added after `bids` exists: circular reference)
    await queryRunner.query(`
      CREATE TABLE \`ad_biddings\` (
        \`ad_id\`            INT           NOT NULL,
        \`min_price\`        DECIMAL(12,2) NOT NULL,
        \`expires_at\`       DATETIME(6)   NULL,
        \`decision_ends_at\` DATETIME(6)   NULL,
        \`status\`           ENUM('OPEN','ENDED','ACCEPTED','CLOSED') NOT NULL DEFAULT 'OPEN',
        \`highest_bid_id\`   INT           NULL,
        \`highest_amount\`   DECIMAL(12,2) NULL,
        \`bid_count\`        INT           NOT NULL DEFAULT 0,
        \`accepted_bid_id\`  INT           NULL,
        \`created_at\`       DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updated_at\`       DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`ad_id\`),
        CONSTRAINT \`chk_ad_biddings_min_price\` CHECK (\`min_price\` > 0),
        CONSTRAINT \`fk_ad_biddings_ad\`
          FOREIGN KEY (\`ad_id\`) REFERENCES \`advertisements\`(\`id\`)
          ON DELETE CASCADE ON UPDATE NO ACTION
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      CREATE INDEX \`idx_ad_biddings_status_expires\`
      ON \`ad_biddings\` (\`status\`, \`expires_at\`)
    `);
    await queryRunner.query(`
      CREATE INDEX \`idx_ad_biddings_status_decision\`
      ON \`ad_biddings\` (\`status\`, \`decision_ends_at\`)
    `);

    // 2. bids
    await queryRunner.query(`
      CREATE TABLE \`bids\` (
        \`id\`              INT           NOT NULL AUTO_INCREMENT,
        \`ad_id\`           INT           NOT NULL,
        \`buyer_id\`        INT           NOT NULL,
        \`amount\`          DECIMAL(12,2) NOT NULL,
        \`status\`          ENUM('PENDING','ACCEPTED','REJECTED','OUTDATED','WITHDRAWN','EXPIRED') NOT NULL DEFAULT 'PENDING',
        \`address\`         TEXT          NOT NULL,
        \`message\`         TEXT          NULL,
        \`idempotency_key\` VARCHAR(64)   NOT NULL,
        \`request_hash\`    CHAR(64)      NOT NULL,
        \`active_slot\`     TINYINT GENERATED ALWAYS AS (IF(\`status\` = 'PENDING', 1, NULL)) STORED,
        \`created_at\`      DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updated_at\`      DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        CONSTRAINT \`chk_bids_amount\` CHECK (\`amount\` > 0),
        CONSTRAINT \`uq_bids_buyer_idempotency\` UNIQUE (\`buyer_id\`, \`idempotency_key\`),
        CONSTRAINT \`uq_bids_ad_buyer_active\`   UNIQUE (\`ad_id\`, \`buyer_id\`, \`active_slot\`),
        CONSTRAINT \`uq_bids_ad_amount_active\`  UNIQUE (\`ad_id\`, \`amount\`, \`active_slot\`),
        CONSTRAINT \`fk_bids_ad_bidding\`
          FOREIGN KEY (\`ad_id\`) REFERENCES \`ad_biddings\`(\`ad_id\`)
          ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT \`fk_bids_buyer\`
          FOREIGN KEY (\`buyer_id\`) REFERENCES \`users\`(\`id\`)
          ON DELETE CASCADE ON UPDATE NO ACTION
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      CREATE INDEX \`idx_bids_ad_status_amount\`
      ON \`bids\` (\`ad_id\`, \`status\`, \`amount\`)
    `);
    await queryRunner.query(`
      CREATE INDEX \`idx_bids_buyer_created\`
      ON \`bids\` (\`buyer_id\`, \`created_at\`)
    `);

    // 3. Back-references from ad_biddings to bids
    await queryRunner.query(`
      ALTER TABLE \`ad_biddings\`
        ADD CONSTRAINT \`fk_ad_biddings_highest_bid\`
          FOREIGN KEY (\`highest_bid_id\`) REFERENCES \`bids\`(\`id\`)
          ON DELETE SET NULL ON UPDATE NO ACTION,
        ADD CONSTRAINT \`fk_ad_biddings_accepted_bid\`
          FOREIGN KEY (\`accepted_bid_id\`) REFERENCES \`bids\`(\`id\`)
          ON DELETE SET NULL ON UPDATE NO ACTION
    `);

    // 4. orders: agreed price + originating bid
    await queryRunner.query(`
      ALTER TABLE \`orders\`
        ADD COLUMN \`agreed_price\` DECIMAL(12,2) NULL,
        ADD COLUMN \`bid_id\`       INT           NULL
    `);
    await queryRunner.query(`
      ALTER TABLE \`orders\`
        ADD CONSTRAINT \`uq_orders_bid\` UNIQUE (\`bid_id\`),
        ADD CONSTRAINT \`fk_orders_bid\`
          FOREIGN KEY (\`bid_id\`) REFERENCES \`bids\`(\`id\`)
          ON DELETE SET NULL ON UPDATE NO ACTION
    `);

    // 5. notifications.type ENUM: add bidding types (existing values preserved)
    await queryRunner.query(`
      ALTER TABLE \`notifications\`
      MODIFY COLUMN \`type\` ENUM(
        'ORDER_PLACED','ORDER_SHIPPED','ORDER_CANCELLED','ORDER_DELIVERED',
        'BID_PLACED','BID_OUTBID','BID_ACCEPTED','BID_REJECTED','BID_ENDED','BID_EXPIRED'
      ) NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // notifications: drop rows using bidding types, then restore the old ENUM
    await queryRunner.query(`
      DELETE FROM \`notifications\` WHERE \`type\` LIKE 'BID\\_%'
    `);
    await queryRunner.query(`
      ALTER TABLE \`notifications\`
      MODIFY COLUMN \`type\` ENUM(
        'ORDER_PLACED','ORDER_SHIPPED','ORDER_CANCELLED','ORDER_DELIVERED'
      ) NOT NULL
    `);

    await queryRunner.query(
      `ALTER TABLE \`orders\` DROP FOREIGN KEY \`fk_orders_bid\``,
    );
    await queryRunner.query(`ALTER TABLE \`orders\` DROP INDEX \`uq_orders_bid\``);
    await queryRunner.query(
      `ALTER TABLE \`orders\` DROP COLUMN \`bid_id\`, DROP COLUMN \`agreed_price\``,
    );

    await queryRunner.query(
      `ALTER TABLE \`ad_biddings\` DROP FOREIGN KEY \`fk_ad_biddings_accepted_bid\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`ad_biddings\` DROP FOREIGN KEY \`fk_ad_biddings_highest_bid\``,
    );

    await queryRunner.query(`DROP TABLE \`bids\``);
    await queryRunner.query(`DROP TABLE \`ad_biddings\``);
  }
}
