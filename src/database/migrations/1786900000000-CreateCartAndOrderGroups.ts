import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Cart (guest or user owned), cart lines, checkout order groups, and the
 * orders.order_group_id link.
 *
 * Note: the XOR CHECK on carts needs MySQL >= 8.0.16 to be enforced (older
 * versions parse and ignore it). Services must also enforce it.
 */
export class CreateCartAndOrderGroups1786900000000
  implements MigrationInterface
{
  name = 'CreateCartAndOrderGroups1786900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE \`carts\` (
        \`id\`         INT          NOT NULL AUTO_INCREMENT,
        \`user_id\`    INT          NULL,
        \`guest_id\`   VARCHAR(36)  NULL,
        \`created_at\` DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updated_at\` DATETIME(6)  NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uq_carts_user\` (\`user_id\`),
        UNIQUE KEY \`uq_carts_guest\` (\`guest_id\`),
        CONSTRAINT \`fk_carts_user\` FOREIGN KEY (\`user_id\`)
          REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT \`fk_carts_guest\` FOREIGN KEY (\`guest_id\`)
          REFERENCES \`guest_sessions\`(\`guest_id\`) ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT \`chk_carts_single_owner\`
          CHECK ((\`user_id\` IS NULL) <> (\`guest_id\` IS NULL))
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      CREATE TABLE \`cart_items\` (
        \`id\`               INT           NOT NULL AUTO_INCREMENT,
        \`cart_id\`          INT           NOT NULL,
        \`advertisement_id\` INT           NOT NULL,
        \`quantity\`         TINYINT UNSIGNED NOT NULL DEFAULT 1,
        \`unit_price_at_add\` DECIMAL(10,2) NOT NULL,
        \`created_at\`       DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updated_at\`       DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uq_cart_items_cart_ad\` (\`cart_id\`, \`advertisement_id\`),
        KEY \`idx_cart_items_ad\` (\`advertisement_id\`),
        CONSTRAINT \`fk_cart_items_cart\` FOREIGN KEY (\`cart_id\`)
          REFERENCES \`carts\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION,
        CONSTRAINT \`fk_cart_items_ad\` FOREIGN KEY (\`advertisement_id\`)
          REFERENCES \`advertisements\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      CREATE TABLE \`order_groups\` (
        \`id\`                INT           NOT NULL AUTO_INCREMENT,
        \`buyer_id\`          INT           NOT NULL,
        \`item_count\`        INT           NOT NULL,
        \`total_price\`       DECIMAL(12,2) NOT NULL,
        \`currency\`          CHAR(3)       NOT NULL DEFAULT 'LKR',
        \`address\`           TEXT          NOT NULL,
        \`message\`           TEXT          NULL,
        \`payment_status\`    ENUM('UNPAID','PAID','FAILED','REFUNDED') NOT NULL DEFAULT 'UNPAID',
        \`payment_reference\` VARCHAR(100)  NULL,
        \`idempotency_key\`   VARCHAR(64)   NOT NULL,
        \`request_hash\`      CHAR(64)      NOT NULL,
        \`created_at\`        DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uq_order_groups_buyer_key\` (\`buyer_id\`, \`idempotency_key\`),
        CONSTRAINT \`fk_order_groups_buyer\` FOREIGN KEY (\`buyer_id\`)
          REFERENCES \`users\`(\`id\`) ON DELETE CASCADE ON UPDATE NO ACTION
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      ALTER TABLE \`orders\`
        ADD COLUMN \`order_group_id\` INT NULL,
        ADD KEY \`idx_orders_group\` (\`order_group_id\`),
        ADD CONSTRAINT \`fk_orders_order_group\` FOREIGN KEY (\`order_group_id\`)
          REFERENCES \`order_groups\`(\`id\`) ON DELETE SET NULL ON UPDATE NO ACTION
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`orders\`
        DROP FOREIGN KEY \`fk_orders_order_group\`,
        DROP KEY \`idx_orders_group\`,
        DROP COLUMN \`order_group_id\`
    `);
    await queryRunner.query(`DROP TABLE \`order_groups\``);
    await queryRunner.query(`DROP TABLE \`cart_items\``);
    await queryRunner.query(`DROP TABLE \`carts\``);
  }
}
