const path = require('path');
const {Sequelize} = require('sequelize');

const migrationV1 = require(path.join('..', '..', 'modules', 'staff-management-system', 'migrations', 'staff-management-system_LoaRequest__V1.js'));
const migrationV2 = require(path.join('..', '..', 'modules', 'staff-management-system', 'migrations', 'staff-management-system_LoaRequest__V2.js'));

function makeSequelize() {
    return new Sequelize({dialect: 'sqlite', storage: ':memory:', logging: false});
}

describe('staff-management-system LoaRequest V1 & V2 migrations', () => {
    test('pre-V1 schema upgrades cleanly through V1 and V2, migrating legacy statuses and adding all columns', async () => {
        const sequelize = makeSequelize();
        const queryInterface = sequelize.getQueryInterface();

        await sequelize.query(`CREATE TABLE staff_management_loa_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            "userId" VARCHAR(255) NOT NULL,
            type VARCHAR(255) NOT NULL,
            reason TEXT NOT NULL,
            "startDate" DATETIME NOT NULL,
            "endDate" DATETIME NOT NULL,
            status VARCHAR(255) DEFAULT 'PENDING',
            "approverId" VARCHAR(255),
            "rejectionReason" TEXT,
            "createdAt" DATETIME,
            "updatedAt" DATETIME
        )`);

        const now = Date.now();
        const past = new Date(now - 2 * 86400000).toISOString();
        const futureStart = new Date(now + 86400000).toISOString();
        const futureEnd = new Date(now + 3 * 86400000).toISOString();
        const isoNow = new Date(now).toISOString();

        await sequelize.query(
            `INSERT INTO staff_management_loa_requests ("userId", type, reason, "startDate", "endDate", status, "createdAt", "updatedAt") VALUES
            ('u_sched', 'LOA', 'r1', ?, ?, 'APPROVED', ?, ?),
            ('u_act', 'LOA', 'r2', ?, ?, 'APPROVED', ?, ?),
            ('u_exp', 'RA', 'r3', ?, ?, 'APPROVED', ?, ?),
            ('u_early', 'LOA', 'r4', ?, ?, 'ENDED', ?, ?)`,
            {
                replacements: [
                    futureStart, futureEnd, isoNow, isoNow,
                    past, futureEnd, isoNow, isoNow,
                    past, past, isoNow, isoNow,
                    past, past, isoNow, isoNow
                ]
            }
        );

        await migrationV1.up({context: {queryInterface, sequelize}});
        await migrationV2.up({context: {queryInterface, sequelize}});

        const cols = await queryInterface.describeTable('staff_management_loa_requests');
        expect(cols.note).toBeDefined();
        expect(cols.reminderSent).toBeDefined();
        expect(cols.logChannelId).toBeDefined();
        expect(cols.logMessageId).toBeDefined();

        const [rows] = await sequelize.query('SELECT "userId", status FROM staff_management_loa_requests');
        const byUser = Object.fromEntries(rows.map(r => [r.userId, r.status]));
        expect(byUser).toEqual({
            u_sched: 'SCHEDULED',
            u_act: 'ACTIVE',
            u_exp: 'EXPIRED',
            u_early: 'ENDED_EARLY'
        });

        await sequelize.close();
    });

    test('V1-already-applied database (missing logChannelId/logMessageId) adds them via V2', async () => {
        const sequelize = makeSequelize();
        const queryInterface = sequelize.getQueryInterface();

        await sequelize.query(`CREATE TABLE staff_management_loa_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            "userId" VARCHAR(255) NOT NULL,
            type VARCHAR(255) NOT NULL,
            reason TEXT NOT NULL,
            "startDate" DATETIME NOT NULL,
            "endDate" DATETIME NOT NULL,
            status VARCHAR(255) DEFAULT 'PENDING',
            "approverId" VARCHAR(255),
            "rejectionReason" TEXT,
            note TEXT,
            "reminderSent" TINYINT(1) DEFAULT 0,
            "createdAt" DATETIME,
            "updatedAt" DATETIME
        )`);

        await migrationV2.up({context: {queryInterface, sequelize}});

        const cols = await queryInterface.describeTable('staff_management_loa_requests');
        expect(cols.logChannelId).toBeDefined();
        expect(cols.logMessageId).toBeDefined();

        await sequelize.close();
    });

    test('current schema: V1 and V2 are safe idempotent no-ops', async () => {
        const sequelize = makeSequelize();
        const queryInterface = sequelize.getQueryInterface();

        await sequelize.query(`CREATE TABLE staff_management_loa_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            "userId" VARCHAR(255) NOT NULL,
            type VARCHAR(255) NOT NULL,
            reason TEXT NOT NULL,
            "startDate" DATETIME NOT NULL,
            "endDate" DATETIME NOT NULL,
            status VARCHAR(255) DEFAULT 'PENDING',
            "approverId" VARCHAR(255),
            "rejectionReason" TEXT,
            note TEXT,
            "reminderSent" TINYINT(1) DEFAULT 0,
            "logChannelId" VARCHAR(255),
            "logMessageId" VARCHAR(255),
            "createdAt" DATETIME,
            "updatedAt" DATETIME
        )`);

        await expect(migrationV1.up({context: {queryInterface, sequelize}})).resolves.toBeUndefined();
        await expect(migrationV2.up({context: {queryInterface, sequelize}})).resolves.toBeUndefined();

        await sequelize.close();
    });
});
