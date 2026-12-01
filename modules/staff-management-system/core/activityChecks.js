/**
 * Activity checks logic for the Staff Management module
 * @module staff-management-system
 * @author itskevinnn
 */

const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder
} = require('discord.js');
const { Op } = require('sequelize');
const schedule = require('node-schedule');
const { embedTypeV2, dateToDiscordTimestamp } = require('../../../src/functions/helpers');
const { localize } = require('../../../src/functions/localize');
const {
    getConfig,
    getSafeChannelId,
    applyFooter,
    formatRoleMentions,
    getIsoWeekNumber
} = require('./localHelpers');

// ---------- Activity Checks ----------
async function startActivityCheck(client, interactionOrChannel, isAutomated = false) {
    const config = getConfig(client, 'activity-checks');
    const ActivityCheck = client.models['staff-management-system']['ActivityCheck'];

    if (await ActivityCheck.findOne({
        where: {status: 'ACTIVE'}
    })) {
        return !isAutomated && interactionOrChannel.editReply
            ? interactionOrChannel.editReply({content: localize('staff-management-system', 'err-ac-act')})
            : null;
    }

    const rolesToCheck = config.targetRoles?.length
        ? config.targetRoles
        : (getConfig(client, 'configuration')?.staffRoles || []);
    if (!rolesToCheck.length) return !isAutomated && interactionOrChannel.editReply
        ? interactionOrChannel.editReply({
            content: localize('staff-management-system', 'err-ac-norole')
        })
        : null;

    const targetChannel = isAutomated
        ? interactionOrChannel
        : (interactionOrChannel.options.getChannel('channel') || interactionOrChannel.guild.channels.cache.get(getSafeChannelId(config.sendingChannel)) || interactionOrChannel.channel);
    if (!targetChannel) return !isAutomated && interactionOrChannel.editReply
        ? interactionOrChannel.editReply({
            content: localize('staff-management-system', 'err-ac-invchan')
        })
        : null;

    const durationHours = config.timeframe || 24;
    const endTime = new Date(Date.now() + durationHours * 60 * 60 * 1000);
    const generalConfig = getConfig(client, 'configuration') || {};
    const initiator = isAutomated
        ? localize('staff-management-system', 'label-system')
        : interactionOrChannel.user.toString();

    const responseButtonRow = new ActionRowBuilder()
        .addComponents(
            new ButtonBuilder()
                .setCustomId('staff-mgmt_ac-respond')
                .setLabel(localize('staff-management-system', 'ac-confirm-btn'))
                .setStyle(ButtonStyle.Success)
                .setEmoji('✅')
        )
        .toJSON();

    const msgOpts = await embedTypeV2(config.checkMessage, {
        '%end-time%': dateToDiscordTimestamp(endTime, 'F'),
        '%duration%': durationHours.toString(),
        '%staff-mention%': formatRoleMentions(generalConfig.staffRoles),
        '%supervisor-mention%': formatRoleMentions(generalConfig.supervisorRoles),
        '%management-mention%': formatRoleMentions(generalConfig.managementRoles),
        '%initiator%': initiator
    }, {
        components: [responseButtonRow]
    });

    if (msgOpts?.content?.trim() === '') delete msgOpts.content;

    try {
        const checkMessage = await targetChannel.send(msgOpts);
        if (!isAutomated && interactionOrChannel.editReply) await interactionOrChannel.editReply({
            content: localize('staff-management-system', 'succ-ac-start', {
                channel: targetChannel.id,
                hours: durationHours
            })
        });

        const record = await ActivityCheck.create({
            messageId: checkMessage.id,
            channelId: targetChannel.id,
            endTime,
            targetRoles: JSON.stringify(rolesToCheck),
            status: 'ACTIVE',
            initiatorId: isAutomated ? null : interactionOrChannel.user.id,
            isAutomated
        });
        schedule.scheduleJob(endTime, async () => {
            const currentCheck = await ActivityCheck.findByPk(record.id);
            if (currentCheck && currentCheck.status === 'ACTIVE') await endActivityCheckProcess(client, currentCheck);
        });
    } catch (e) {
        if (!isAutomated && interactionOrChannel.editReply) interactionOrChannel.editReply({
            content: localize('staff-management-system', 'err-ac-perms', {channel: targetChannel.id})
        });
    }
}

async function endActivityCheckProcess(client, activeCheck) {
    await activeCheck.update({ status: 'ENDED' });
    const guild = client.guilds.cache.get(client.guildID);
    if (!guild) return;

    const config = getConfig(client, 'activity-checks');
    const logChannel = guild.channels.cache.get(getSafeChannelId(config.logChannel) || getSafeChannelId(getConfig(client, 'configuration')?.generalLogChannel));
    if (!logChannel) return;

    const targetRoles = JSON.parse(activeCheck.targetRoles || '[]');
    const ActivityCheckResponse = client.models['staff-management-system']['ActivityCheckResponse'];
    const responses = await ActivityCheckResponse.findAll({
        where: { activityCheckId: activeCheck.id },
        attributes: ['userId']
    });

    const respondedUserIds = new Set(responses.map(response => response.userId));
    const StaffProfile = client.models['staff-management-system']['StaffProfile'];
    const expectedMembers = guild.members.cache.filter(m => !m.user.bot && m.roles.cache.some(r => targetRoles.includes(r.id)));
    const [responded, exceptions, failed] = [[], [], []];
    const expectedIds = [...expectedMembers.keys()];
    const profiles = await StaffProfile.findAll({
        where: {
            userId: {[Op.in]: expectedIds}
        }
    });
    const initiator = (activeCheck.isAutomated || !activeCheck.initiatorId)
        ? localize('staff-management-system', 'label-system')
        : `<@${activeCheck.initiatorId}>`;

    expectedMembers.forEach(member => {
        if (respondedUserIds.has(member.id)) return responded.push(member);

        let isException = false;
        const prof = profiles.find(p => p.userId === member.id);
        const isLoa = prof?.activityStatus === 'LOA';
        const isRa = prof?.activityStatus === 'RA';

        if (config.exceptionsType === 'Only LoA' && isLoa) isException = true;
        else if (config.exceptionsType === 'Only RA' && isRa) isException = true;
        else if (config.exceptionsType === 'LoA and RA' && (isLoa || isRa)) isException = true;
        else if (config.exceptionsType === 'Custom role(s)' && member.roles.cache.some(r => config.customExceptionRoles?.includes(r.id))) isException = true;

        isException
            ? exceptions.push(member)
            : failed.push(member);
    });

    try {
        const msg = await guild.channels.cache.get(activeCheck.channelId)?.messages.fetch(activeCheck.messageId);
        if (msg) {
            const endTemplate = config.endCheckMessage;
            const endedMessage = await embedTypeV2(
                endTemplate,
                {
                    '%end-time%': dateToDiscordTimestamp(new Date(), 'F'),
                    '%duration%': (config.timeframe || 24).toString(),
                    '%staff-mention%': formatRoleMentions(config.staffRoles),
                    '%supervisor-mention%': formatRoleMentions(config.supervisorRoles),
                    '%management-mention%': formatRoleMentions(config.managementRoles),
                    '%initiator%': initiator,
                    '%responded-count%': responded.length.toString()
                },
                {
                    components: []
                }
            );

            if (endedMessage?.content?.trim() === '') {
                delete endedMessage.content;
            }

            await msg.edit(endedMessage);
        }
    } catch (e) {
    }

    const embed = applyFooter(client, new EmbedBuilder()
        .setTitle(localize('staff-management-system', 'ac-res-title'))
        .setColor('Blurple')
        .addFields(
            {
                name: localize('staff-management-system', 'ac-f-res', {count: responded.length }
                ),
                value: responded.length
                    ? responded.map(m => `<@${m.id}>`).join(', ').substring(0, 1024)
                    : localize('staff-management-system', 'info-none')
            },
            {
                name: localize('staff-management-system', 'ac-f-fail', {
                    count: failed.length
                }),
                value: failed.length
                    ? failed.map(m => `<@${m.id}>`).join(', ').substring(0, 1024)
                    : localize('staff-management-system', 'info-none')
            },
            {
                name: localize('staff-management-system', 'ac-f-exc', {
                    count: exceptions.length
                }),
                value: exceptions.length
                    ? exceptions.map(m => `<@${m.id}>`).join(', ').substring(0, 1024)
                    : localize('staff-management-system', 'info-none')
            }
        )
    );

    const pingText = (config.pingResults && config.pingRoles?.length)
        ? config.pingRoles.map(rId => `<@&${rId}>`).join(' ')
        : null;
    const finalMessage = { embeds: [embed.toJSON()] };
    if (pingText) finalMessage.content = pingText;

    await logChannel.send(finalMessage).catch((e) => {
        client.logger.error(localize('staff-management-system', 'log-ac-send-fail', {
            error: e.message
        }));
    });
}

function initActivityCheckAutomation(client) {
    const config = getConfig(client, 'activity-checks');
    if (!config?.enableActivityChecks || !config?.automatedChecks) return;

    let cronString = config.automatedCheckInterval === 'Cronjob'
        ? config.automatedCheckCronjob
        : null;
    if (!cronString) {
        const dayMap = {
            'Monday': 1,
            'Tuesday': 2,
            'Wednesday': 3,
            'Thursday': 4,
            'Friday': 5,
            'Saturday': 6,
            'Sunday': 7
        }[config.automatedCheckWeekDay] || 1;
        if (['Weekly', 'Biweekly'].includes(config.automatedCheckInterval)) cronString = `0 12 * * ${dayMap}`;
        else if (config.automatedCheckInterval === 'Monthly') {
            const startDay = [1, 8, 15, 22][(config.automatedCheckMonthWeek || 1) - 1];
            cronString = `0 12 ${startDay}-${startDay + 6} * ${dayMap}`;
        }
    }
    if (!cronString) return;

    const jobName = 'automated-activity-check';
    const existingJob = schedule.scheduledJobs[jobName];
    if (existingJob) existingJob.cancel();
    schedule.scheduleJob(jobName, cronString, async () => {
        if (config.automatedCheckInterval === 'Biweekly' && getIsoWeekNumber(new Date()) % 2 !== 0) {
            return;
        }

        const channel = client.guilds.cache.get(client.guildID)?.channels.cache.get(getSafeChannelId(config.sendingChannel));
        if (channel) {
            client.logger.info(`[Activity Checks] Starting automated check.`);
            await startActivityCheck(client, channel, true);
        }
    });
}

function canManageChecks(client, member) {
    if (member.permissions.has('Administrator')) return true;
    const config = client.configurations['staff-management-system']['configuration'] || {};
    const supRoles = config.supervisorRoles || [];
    const mgmtRoles = config.managementRoles || [];
    return member.roles.cache.some(r => supRoles.includes(r.id) || mgmtRoles.includes(r.id));
}

module.exports = {
    canManageChecks,
    startActivityCheck,
    endActivityCheckProcess,
    initActivityCheckAutomation,
    getIsoWeekNumber
};
