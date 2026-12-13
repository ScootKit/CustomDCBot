const { DataTypes, Model } = require('sequelize');

module.exports = class StaffManagementStatusListMessage extends Model {
    static init(sequelize) {
        return super.init({
            type: {
                type: DataTypes.STRING,
                primaryKey: true,
                allowNull: false
            },
            channelId: {
                type: DataTypes.STRING,
                allowNull: false
            },
            messageId: {
                type: DataTypes.STRING,
                allowNull: true
            }
        }, {
            tableName: 'staff_management_status_list_messages',
            timestamps: true,
            sequelize
        });
    }
};

module.exports.config = {
    name: 'StatusListMessage',
    module: 'staff-management-system'
};
