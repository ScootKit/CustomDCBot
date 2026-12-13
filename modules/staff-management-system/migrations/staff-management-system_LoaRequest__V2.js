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
            if (!description.logChannelId) {
                await queryInterface.addColumn(TABLE, 'logChannelId', {
                    type: DataTypes.STRING,
                    allowNull: true
                }, { transaction });
            }
            if (!description.logMessageId) {
                await queryInterface.addColumn(TABLE, 'logMessageId', {
                    type: DataTypes.STRING,
                    allowNull: true
                }, { transaction });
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
            if (description.logMessageId) await queryInterface.removeColumn(TABLE, 'logMessageId', { transaction });
            if (description.logChannelId) await queryInterface.removeColumn(TABLE, 'logChannelId', { transaction });
        });
    }
};
