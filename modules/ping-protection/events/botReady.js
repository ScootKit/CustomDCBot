const {
    enforceRetention
} = require('../core/records');
const {
    syncNativeAutoMod
} = require('../core/moderation');
const {
    scheduleActiveToggleExpirations
} = require('../core/toggle');
const schedule = require('node-schedule');

module.exports.run = async function (client) {
    try {
        await enforceRetention(client);
    } catch (error) {
        client.logger?.warn?.(`[Ping Protection] Startup retention failed: ${error.message}`);
    }
    try {
        await scheduleActiveToggleExpirations(client);
    } catch (error) {
        client.logger?.warn?.(`[Ping Protection] Startup toggle schedule failed: ${error.message}`);
    }
    await syncNativeAutoMod(client);

    // Daily job
    const job = schedule.scheduleJob('0 3 * * *', async () => {
        try {
            await enforceRetention(client);
        } catch (error) {
            client.logger?.warn?.(`[Ping Protection] Scheduled retention failed: ${error.message}`);
        }
        await syncNativeAutoMod(client);
    });
    client.jobs.push(job);
};