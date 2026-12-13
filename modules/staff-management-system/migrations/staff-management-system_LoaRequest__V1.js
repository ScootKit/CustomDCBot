const { DataTypes } = require('sequelize');

const TABLE = 'staff_management_loa_requests';

module.exports = {
    tables: [TABLE],
    up: async ({
        context: {
            queryInterface,
            sequelize
        }
    }) => {
        await sequelize.transaction(async (transaction) => {
            const description = await queryInterface.describeTable(TABLE).catch(() => ({}));
            if (!description.note) {
                await queryInterface.addColumn(TABLE, 'note', {
                    type: DataTypes.TEXT,
                    allowNull: true
                }, { transaction });
            }
            if (!description.reminderSent) {
                await queryInterface.addColumn(TABLE, 'reminderSent', {
                    type: DataTypes.BOOLEAN,
                    defaultValue: false
                }, { transaction });
            }

            // Migrate legacy APPROVED / ENDED statuses to accurate lifecycle statuses
            if (Object.keys(description).length > 0) {
                const now = new Date();
                await sequelize.query(
                    `UPDATE ${TABLE} SET status = 'SCHEDULED' WHERE status = 'APPROVED' AND startDate > :now`,
                    { replacements: { now }, transaction }
                );
                await sequelize.query(
                    `UPDATE ${TABLE} SET status = 'ACTIVE' WHERE status = 'APPROVED' AND endDate > :now`,
                    { replacements: { now }, transaction }
                );
                await sequelize.query(
                    `UPDATE ${TABLE} SET status = 'EXPIRED' WHERE status = 'APPROVED' AND endDate <= :now`,
                    { replacements: { now }, transaction }
                );
                await sequelize.query(
                    `UPDATE ${TABLE} SET status = 'ENDED_EARLY' WHERE status = 'ENDED'`,
                    { transaction }
                );
            }
        });
    },
    down: async ({
        context: {
            queryInterface,
            sequelize
        }
    }) => {
        await sequelize.transaction(async (transaction) => {
            const description = await queryInterface.describeTable(TABLE).catch(() => ({}));
            if (Object.keys(description).length > 0) {
                await sequelize.query(
                    `UPDATE ${TABLE} SET status = 'APPROVED' WHERE status IN ('SCHEDULED', 'ACTIVE', 'EXPIRED')`,
                    { transaction }
                );
                await sequelize.query(
                    `UPDATE ${TABLE} SET status = 'ENDED' WHERE status = 'ENDED_EARLY'`,
                    { transaction }
                );
            }
            if (description.reminderSent) await queryInterface.removeColumn(TABLE, 'reminderSent', { transaction });
            if (description.note) await queryInterface.removeColumn(TABLE, 'note', { transaction });
        });
    }
};
