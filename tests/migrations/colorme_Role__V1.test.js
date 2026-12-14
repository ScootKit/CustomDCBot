const path = require('path');
const {
    Sequelize,
    DataTypes
} = require('sequelize');

const migration = require(path.join('..', '..', 'modules', 'color-me', 'migrations', 'colorme_Role__V1.js'));

function makeSequelize() {
    return new Sequelize({dialect: 'sqlite', storage: ':memory:', logging: false});
}

async function createLegacyColormeTable(sequelize) {
    const queryInterface = sequelize.getQueryInterface();
    await queryInterface.createTable('colorme_Role', {
        userID: {
            type: DataTypes.STRING,
            primaryKey: true
        },
        roleID: DataTypes.STRING,
        name: DataTypes.STRING,
        color: DataTypes.STRING,
        timestamp: DataTypes.DATE,
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE
    });
}

describe('colorme_Role__V1 migration', () => {
    test('up() renames color to primaryColor and adds secondaryColor/holo', async () => {
        const sequelize = makeSequelize();
        await createLegacyColormeTable(sequelize);

        await sequelize.query(
            'INSERT INTO colorme_Role (userID, roleID, name, color, timestamp, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)',
            {replacements: ['123', '456', 'Test Role', '#ff0000', new Date().toISOString(), new Date().toISOString(), new Date().toISOString()]}
        );

        const queryInterface = sequelize.getQueryInterface();
        await migration.up({
            context: {
                queryInterface,
                sequelize
            }
        });

        const cols = await queryInterface.describeTable('colorme_Role');
        expect(cols.color).toBeUndefined();
        expect(cols.primaryColor).toBeDefined();
        expect(cols.secondaryColor).toBeDefined();
        expect(cols.holo).toBeDefined();

        const [rows] = await sequelize.query('SELECT * FROM colorme_Role WHERE userID = ?', {replacements: ['123']});
        expect(rows[0].roleID).toBe('456');
        expect(rows[0].name).toBe('Test Role');
        expect(rows[0].primaryColor).toBe('#ff0000');
        expect(rows[0].secondaryColor).toBeNull();
        expect(rows[0].holo).toBe(0);

        await sequelize.close();
    });

    test('up() is idempotent — re-running it on an already-migrated table is a no-op', async () => {
        const sequelize = makeSequelize();
        await createLegacyColormeTable(sequelize);

        const queryInterface = sequelize.getQueryInterface();
        await migration.up({
            context: {
                queryInterface,
                sequelize
            }
        });
        await migration.up({
            context: {
                queryInterface,
                sequelize
            }
        });

        const cols = await queryInterface.describeTable('colorme_Role');
        expect(cols.primaryColor).toBeDefined();
        expect(cols.secondaryColor).toBeDefined();
        expect(cols.holo).toBeDefined();

        await sequelize.close();
    });

    test('down() reverses the migration', async () => {
        const sequelize = makeSequelize();
        await createLegacyColormeTable(sequelize);

        const queryInterface = sequelize.getQueryInterface();
        await migration.up({
            context: {
                queryInterface,
                sequelize
            }
        });
        await migration.down({
            context: {
                queryInterface,
                sequelize
            }
        });

        const cols = await queryInterface.describeTable('colorme_Role');
        expect(cols.primaryColor).toBeUndefined();
        expect(cols.secondaryColor).toBeUndefined();
        expect(cols.holo).toBeUndefined();
        expect(cols.color).toBeDefined();

        await sequelize.close();
    });
});
