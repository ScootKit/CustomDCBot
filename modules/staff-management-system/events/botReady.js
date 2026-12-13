const schedule = require('node-schedule');
const { Op } = require('sequelize');
const { localize } = require('../../../src/functions/localize');
const { registerProtectedMessageProvider } = require('../../../src/functions/protectedMessages');
const {
    OPEN_DB_STATUSES,
    activateStatusRequest,
    expireStatusRequest,
    scheduleStatusStart,
    scheduleStatusReminder,
    scheduleStatusExpiry,
    updateAllStatusBoards
} = require('../core/staffStatus');
const { initActivityCheckAutomation } = require('../core/activityChecks');
const suspension_check_job = 'staff-management-checks';

registerProtectedMessageProvider(async (client) => {
    const StatusListMessage = client.models?.['staff-management-system']?.['StatusListMessage'];
    if (!StatusListMessage) return [];
    const rows = await StatusListMessage.findAll({ attributes: ['channelId', 'messageId'] });
    return rows
        .filter(r => r.channelId && r.messageId)
        .map(r => ({ channelId: r.channelId, messageId: r.messageId }));
});

module.exports.run = async (client) => {
    const guild = client.guilds.cache.get(client.guildID);
    try {
        const LoaRequest = client.models['staff-management-system']['LoaRequest'];
        const openRequests = await LoaRequest.findAll({
            where: {
                status: { [Op.in]: OPEN_DB_STATUSES.filter(s => s !== 'PENDING') }
            }
        });

        const now = new Date();
        for (const req of openRequests) {
            if (new Date(req.endDate) <= now) {
                await expireStatusRequest(client, req);
            } else if (req.status === 'SCHEDULED' && new Date(req.startDate) <= now) {
                await activateStatusRequest(client, req);
            } else if (req.status === 'SCHEDULED') {
                scheduleStatusStart(client, req);
                scheduleStatusExpiry(client, req);
            } else {
                if (req.status === 'APPROVED') await req.update({ status: 'ACTIVE' });
                scheduleStatusReminder(client, req);
                scheduleStatusExpiry(client, req);
            }
        }
    } catch (e) {
        client.logger.error(localize('staff-management-system', 'log-sched-fail', {
            error: e.message
        }));
    }

    try {
        await updateAllStatusBoards(client);
    } catch (e) {
        client.logger.error(localize('staff-management-system', 'log-sched-fail', {
            error: e.message
        }));
    }

    if (guild) {
        try {
            await checkExpiredSuspensions(client, guild);
        } catch (e) {
            client.logger.error(localize('staff-management-system', 'log-err-exp-susp', {
                error: e.message
            }));
        }
    }

    try {
        initActivityCheckAutomation(client);
    } catch (e) {
        client.logger.error(localize('staff-management-system', 'log-sched-fail', {
            error: e.message
        }));
    }

    const existingJob = schedule.scheduledJobs[suspension_check_job];
    if (existingJob) existingJob.cancel();

    schedule.scheduleJob(suspension_check_job, '0 * * * *', async () => {
        if (!client.botReadyAt) return;

        const guild = client.guilds.cache.get(client.guildID);
        if (!guild) return;

        try {
            await checkExpiredSuspensions(client, guild);
        } catch (e) {
            client.logger.error(localize('staff-management-system', 'log-err-exp-susp', {
                error: e.message
            }));
        }
    });
};

async function checkExpiredSuspensions(client, guild) {
    const Infraction = client.models['staff-management-system']['Infraction'];
    const StaffProfile = client.models['staff-management-system']['StaffProfile'];
    const config = client.configurations['staff-management-system']['infractions'];
    const now = new Date();

    const expiredSuspensions = await Infraction.findAll({
        where: {
            type: 'Suspension',
            active: true,
            expiresAt: {
                [Op.not]: null,
                [Op.lte]: now
            }
        }
    });

    for (const susp of expiredSuspensions) {
        const member = await guild.members.fetch(susp.userId).catch(() => null);
        const profile = await StaffProfile.findByPk(susp.userId);

        try {
            let rolesToRestore = [];
            if (profile?.suspendedRoles) {
                try {
                    const parsed = JSON.parse(profile.suspendedRoles);
                    if (Array.isArray(parsed)) rolesToRestore = parsed;
                } catch (e) {
                    client.logger.warn(
                        `[Staff Management] Failed to parse suspendedRoles for ${susp.userId}: ${e.message}`
                    );
                }
            }
            
            if (member) {
                if (rolesToRestore.length > 0) {
                    await member.roles.add(rolesToRestore).catch(e => {
                        client.logger.warn(
                            `Failed to restore roles for ${member.user.tag}: ${e.message}`
                        );
                    });
                }

                if (config.suspensionRole) {
                    await member.roles.remove(config.suspensionRole).catch(() => {});
                }
            }

            await susp.update({ active: false });

            if (profile) {
                await profile.update({
                    isSuspended: false,
                    suspendedRoles: null
                });
            }

            if (member) {
                client.logger.info(localize('staff-management-system', 'log-susp-end', {
                    tag: member.user.tag
                }));
            }
        } catch (e) {
            client.logger.error(localize('staff-management-system', 'log-susp-err', {
                error: e.message
            }));
        }
    }
}