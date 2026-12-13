/**
 * User panel and related subpages logic for the Staff Management module
 * @module staff-management-system
 * @author itskevinnn
 */

const {
    EmbedBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle
} = require('discord.js');
const { Op } = require('sequelize');
const { dateToDiscordTimestamp } = require('../../../src/functions/helpers');
const { localize } = require('../../../src/functions/localize');
const {
    getConfig,
    applyFooter,
    buildPaginationRow,
    formatDuration,
    formatStatusLabel
} = require('./localHelpers');

// ---------- User Panel ----------
async function generatePanelSubpage(client, targetUser, type, page) {
    if (type === 'infractions') return await generatePanelInfractions(client, targetUser, page);
    if (type === 'promotions') return await generatePanelPromotions(client, targetUser, page);
    if (type === 'reviews') return await generatePanelReviews(client, targetUser, page);
    if (type === 'status') return await generatePanelStatus(client, targetUser, page);
    if (type === 'activity') return await generatePanelActivity(client, targetUser, page);
    return null;
}

// Overview page
async function generateUserPanel(client, targetUser) {
    const embed = applyFooter(client, new EmbedBuilder()
        .setTitle(localize('staff-management-system', 'panel-title', {
            username: targetUser.username
        }))
        .setDescription(localize('staff-management-system', 'panel-desc', {
            mention: targetUser.toString(),
            id: targetUser.id
        }))
        .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }))
        .setColor('Blurple')
    );

    const menu = new StringSelectMenuBuilder()
        .setCustomId(`staff-mgmt_panel-menu_${targetUser.id}`)
        .setPlaceholder(localize('staff-management-system', 'panel-ph'))
        .addOptions(
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'opt-over'))
                .setValue('overview')
                .setEmoji('🏠'),
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'opt-act'))
                .setValue('activity')
                .setEmoji('📋'),
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'opt-inf'))
                .setValue('infractions')
                .setEmoji('⚠️'),
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'opt-prom'))
                .setValue('promotions')
                .setEmoji('🎉'),
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'opt-rev'))
                .setValue('reviews')
                .setEmoji('⭐'),
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'opt-shi'))
                .setValue('shifts')
                .setEmoji('⏱️'),
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'opt-sta'))
                .setValue('status')
                .setEmoji('🌙'),
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'opt-del'))
                .setValue('deletion')
                .setEmoji('🗑️')
        );

    const row = new ActionRowBuilder().addComponents(menu);
    return {
        embeds: [embed.toJSON()],
        components: [row.toJSON()]
    };
}

// Infractions page
async function generatePanelInfractions(client, targetUser, page = 1) {
    const Infraction = client.models['staff-management-system']['Infraction'];
    const allInfractions = await Infraction.findAll({
        where: {userId: targetUser.id}
    });
    const count = allInfractions.length;

    let totalPages = 1;
    if (count > 3) totalPages = 1 + Math.ceil((count - 3) / 5);

    const limit = page === 1 ? 3 : 5;
    const offset = page === 1 ? 0 : 3 + ((page - 2) * 5);

    const typeCounts = {};
    allInfractions.forEach(inf => { typeCounts[inf.type] = (typeCounts[inf.type] || 0) + 1; });
    const typeStrings = Object.entries(typeCounts).map(([type, qty]) => `${type}: **${qty}**`).join('\n');

    const embed = applyFooter(client, new EmbedBuilder()
        .setTitle(localize('staff-management-system', 'p-inf-title', { username: targetUser.username }))
        .setColor('Red')
        .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }))
    );

    let desc = localize('staff-management-system', 'p-inf-desc', {
        count: count, types: typeStrings || localize('staff-management-system', 'info-none')
    });

    const rows = await Infraction.findAll({
        where: {userId: targetUser.id},
        order: [['createdAt', 'DESC']],
        limit,
        offset
    });

    if (rows.length === 0) {
        desc = desc + localize('staff-management-system', 'p-no-hist');
    } else {
        desc = desc + rows.map(r => {
            const statusIcon = r.active ? '🔴' : localize('staff-management-system', 'icon-voided');
            const expiry = r.expiresAt ? `\n**${localize('staff-management-system', 'label-exp')}:** ${dateToDiscordTimestamp(r.expiresAt, 'R')}` : '';
            return `**${statusIcon} ${localize('staff-management-system', 'label-case')} #${r.caseId} - ${r.type}**\n**${localize('staff-management-system', 'label-date')}:** ${dateToDiscordTimestamp(r.createdAt, 'f')}\n**${localize('staff-management-system', 'general-rsn')}:** ${r.reason}${expiry}`;
        }).join('\n\n');
    }

    embed.setDescription(desc);
    embed.addFields({ name: '\u200b', value: localize('staff-management-system', 'page-count', { page, total: totalPages }) });

    const menu = ActionRowBuilder.from((await generateUserPanel(client, targetUser)).components[0]);
    menu.components[0].options.find(opt => opt.data.value === 'infractions').data.default = true;

    const paginationRow = buildPaginationRow(
        `staff-mgmt_panel-inf_${targetUser.id}_${page - 1}`,
        'panel_inf_count',
        `staff-mgmt_panel-inf_${targetUser.id}_${page + 1}`,
        page,
        totalPages
    );

    return {
        embeds: [embed.toJSON()],
        components: [menu.toJSON(), paginationRow.toJSON()]
    };
}

// Promotions page
async function generatePanelPromotions(client, targetUser, page = 1) {
    const Promotion = client.models['staff-management-system']['Promotion'];
    const count = await Promotion.count({
        where: {userId: targetUser.id}
    });

    let totalPages = 1;
    if (count > 3) totalPages = 1 + Math.ceil((count - 3) / 5);

    const limit = page === 1
        ? 3
        : 5;
    const offset = page === 1
        ? 0
        : 3 + ((page - 2) * 5);

    const embed = applyFooter(client, new EmbedBuilder()
        .setTitle(localize('staff-management-system', 'p-prom-title', {
            username: targetUser.username
        }))
        .setColor('Gold')
        .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }))
    );

    let desc = localize('staff-management-system', 'p-prom-desc', { count: count });
    const rows = await Promotion.findAll({
        where: {userId: targetUser.id},
        order: [['createdAt', 'DESC']],
        limit,
        offset
    });

    if (rows.length === 0) {
        desc = desc + localize('staff-management-system', 'p-no-hist');
    } else {
        desc = desc + rows.map(r => `**${localize('staff-management-system', 'label-role')}:** <@&${r.newRole}>\n**${localize('staff-management-system', 'label-prom-by')}:** <@${r.issuerId}>\n**${localize('staff-management-system', 'label-date')}:** ${dateToDiscordTimestamp(r.createdAt, 'R')}\n**${localize('staff-management-system', 'general-rsn')}:** ${r.reason}`).join('\n\n');
    }

    embed.setDescription(desc);
    embed.addFields({ name: '\u200b', value: localize('staff-management-system', 'page-count', { page, total: totalPages }) });

    const menu = ActionRowBuilder.from((await generateUserPanel(client, targetUser)).components[0]);
    menu.components[0].options.find(opt => opt.data.value === 'promotions').data.default = true;

    const paginationRow = buildPaginationRow(
        `staff-mgmt_panel-prom_${targetUser.id}_${page - 1}`,
        'panel_prom_count',
        `staff-mgmt_panel-prom_${targetUser.id}_${page + 1}`,
        page,
        totalPages
    );

    return {
        embeds: [embed.toJSON()],
        components: [menu.toJSON(), paginationRow.toJSON()]
    };
}

// Reviews page
async function generatePanelReviews(client, targetUser, page = 1) {
    const Review = client.models['staff-management-system']['StaffReview'];
    const allReviews = await Review.findAll({
        where: {targetId: targetUser.id}
    });
    const count = allReviews.length;

    let totalPages = 1;
    if (count > 3) totalPages = 1 + Math.ceil((count - 3) / 5);

    const limit = page === 1 ? 3 : 5;
    const offset = page === 1 ? 0 : 3 + ((page - 2) * 5);

    const avg = count
        ? (allReviews.reduce((a, b) => a + b.stars, 0) / count).toFixed(1)
        : 0;

    const embed = applyFooter(client, new EmbedBuilder()
        .setTitle(localize('staff-management-system', 'p-rev-title', {
            username: targetUser.username
        }))
        .setColor('Gold')
        .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }))
    );

    let desc = localize('staff-management-system', 'p-rev-desc', { count: count, avg: avg });

    const rows = await Review.findAll({
        where: {targetId: targetUser.id},
        order: [['createdAt', 'DESC']],
        limit,
        offset
    });
    if (rows.length === 0) desc = desc + localize('staff-management-system', 'p-no-hist');
    else desc = desc + rows.map(r => `**${'⭐'.repeat(r.stars)}** ${localize('staff-management-system', 'label-by')} <@${r.authorId}>\n"${r.comment}"`).join('\n\n');

    embed.setDescription(desc);
    embed.addFields({
        name: '\u200b',
        value: localize('staff-management-system', 'page-count', {
            page, total: totalPages
        })
    });

    const menu = ActionRowBuilder.from((await generateUserPanel(client, targetUser)).components[0]);
    menu.components[0].options.find(opt => opt.data.value === 'reviews').data.default = true;

    const paginationRow = buildPaginationRow(
        `staff-mgmt_panel-rev_${targetUser.id}_${page - 1}`,
        'panel_rev_count',
        `staff-mgmt_panel-rev_${targetUser.id}_${page + 1}`,
        page,
        totalPages
    );

    return {
        embeds: [embed.toJSON()],
        components: [menu.toJSON(), paginationRow.toJSON()]
    };
}

// Status page
async function generatePanelStatus(client, targetUser, page = 1) {
    const LoaRequest = client.models['staff-management-system']['LoaRequest'];
    const allStatuses = await LoaRequest.findAll({
        where: {userId: targetUser.id}
    });
    const count = allStatuses.length;

    let totalPages = 1;
    if (count > 3) totalPages = 1 + Math.ceil((count - 3) / 5);
    const limit = page === 1
        ? 3
        : 5;
    const offset = page === 1
        ? 0
        : 3 + ((page - 2) * 5);

    const activeStatus = allStatuses.find(s => ['ACTIVE', 'SCHEDULED', 'PENDING', 'APPROVED'].includes(s.status) && new Date(s.endDate) > new Date());
    let activeText = localize('staff-management-system', 'info-none');
    if (activeStatus) {
        activeText = `**${activeStatus.type}** (${formatStatusLabel(activeStatus.status)})\n${localize('staff-management-system', 'label-end')}: ${dateToDiscordTimestamp(activeStatus.endDate, 'R')}`;
    }

    const embed = applyFooter(client, new EmbedBuilder()
        .setTitle(localize('staff-management-system', 'p-sta-title', {
            username: targetUser.username
        }))
        .setColor('Green')
        .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }))
    );

    let desc = localize('staff-management-system', 'p-sta-desc', {
        count: count, active: activeText
    });

    const rows = await LoaRequest.findAll({
        where: {userId: targetUser.id},
        order: [['createdAt', 'DESC']],
        limit,
        offset
    });
    if (rows.length === 0) desc = desc + localize('staff-management-system', 'p-no-hist');
    else {
        const icons = {
            ACTIVE: '✅',
            SCHEDULED: '🗓️',
            APPROVED: '✅',
            DENIED: '❌',
            EXPIRED: '⌛',
            ENDED_EARLY: '⏹️',
            ENDED: '⏹️',
            CANCELLED: '🚫',
            PENDING: '🕐'
        };
        desc = desc + rows.map(r => {
            const noteText = r.note && String(r.note).trim() ? String(r.note).trim() : localize('staff-management-system', 'label-na');
            return `**${icons[r.status] || '❓'} ${r.type} - ${formatStatusLabel(r.status)}**\n` +
                `**${localize('staff-management-system', 'general-start')}:** ${dateToDiscordTimestamp(r.startDate, 'D')}\n` +
                `**${localize('staff-management-system', 'general-end')}:** ${dateToDiscordTimestamp(r.endDate, 'D')}\n` +
                `**${localize('staff-management-system', 'general-rsn')}:** ${r.reason}\n` +
                `**${localize('staff-management-system', 'label-note')}:** ${noteText}`;
        }).join('\n\n');
    }

    embed.setDescription(desc);
    embed.addFields({
        name: '\u200b',
        value: localize('staff-management-system', 'page-count', {
            page,
            total: totalPages
        })
    });

    const menu = ActionRowBuilder.from((await generateUserPanel(client, targetUser)).components[0]);
    menu.components[0].options.find(opt => opt.data.value === 'status').data.default = true;

    const paginationRow = buildPaginationRow(
        `staff-mgmt_panel-stat_${targetUser.id}_${page - 1}`,
        'panel_stat_count',
        `staff-mgmt_panel-stat_${targetUser.id}_${page + 1}`,
        page,
        totalPages
    );

    return {
        embeds: [embed.toJSON()],
        components: [menu.toJSON(), paginationRow.toJSON()]
    };
}

// Activity checks page
async function generatePanelActivity(client, targetUser, page = 1) {
    const ActivityCheck = client.models['staff-management-system']['ActivityCheck'];
    const ActivityCheckResponse = client.models['staff-management-system']['ActivityCheckResponse'];

    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 90);

    const recentChecks = await ActivityCheck.findAll({
        where: {
            createdAt: { [Op.gte]: cutoff }
        },
        order: [['createdAt', 'DESC']]
    });

    if (recentChecks.length === 0) {
        const embed = applyFooter(client, new EmbedBuilder()
            .setTitle(localize('staff-management-system', 'p-act-title', {
                username: targetUser.username
            }))
            .setColor('Blue')
            .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }))
            .setDescription(localize('staff-management-system', 'p-act-desc', { count: 0 }) + localize('staff-management-system', 'p-no-hist'))
        );

        const menu = ActionRowBuilder.from((await generateUserPanel(client, targetUser)).components[0]);
        menu.components[0].options.find(opt => opt.data.value === 'activity').data.default = true;

        return {
            embeds: [embed.toJSON()],
            components: [menu.toJSON()]
        };
    }

    const checkIds = recentChecks.map(check => check.id);
    const responses = await ActivityCheckResponse.findAll({
        where: {
            activityCheckId: { [Op.in]: checkIds },
            userId: targetUser.id
        },
        attributes: ['activityCheckId']
    });

    const respondedCheckIds = new Set(responses.map(response => response.activityCheckId));
    const historyRows = recentChecks.filter(check => respondedCheckIds.has(check.id));

    const count = historyRows.length;
    let totalPages = 1;
    if (count > 3) totalPages = 1 + Math.ceil((count - 3) / 5);
    const limit = page === 1
        ? 3
        : 5;
    const offset = page === 1
        ? 0
        : 3 + ((page - 2) * 5);
    const paginatedRows = historyRows.slice(offset, offset + limit);

    const embed = applyFooter(client, new EmbedBuilder()
        .setTitle(localize('staff-management-system', 'p-act-title', {
            username: targetUser.username
        }))
        .setColor('Blue')
        .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }))
    );

    let desc = localize('staff-management-system', 'p-act-desc', { count });

    if (paginatedRows.length === 0) {
        desc = desc + localize('staff-management-system', 'p-no-hist');
    } else {
        desc = desc + paginatedRows.map(r => `**${localize('staff-management-system', 'label-chk')} ${dateToDiscordTimestamp(r.createdAt, 'D')}**\n` +
            `**${localize('staff-management-system', 'label-end')}:** ${dateToDiscordTimestamp(r.endTime, 'F')}\n` +
            `**${localize('staff-management-system', 'label-chan')}:** <#${r.channelId}>`
        ).join('\n\n');
    }

    embed.setDescription(desc);
    embed.addFields({
        name: '\u200b',
        value: localize('staff-management-system', 'page-count', { page, total: totalPages })
    });

    const menu = ActionRowBuilder.from((await generateUserPanel(client, targetUser)).components[0]);
    menu.components[0].options.find(opt => opt.data.value === 'activity').data.default = true;

    const paginationRow = buildPaginationRow(
        `staff-mgmt_panel-act_${targetUser.id}_${page - 1}`,
        'panel_act_count',
        `staff-mgmt_panel-act_${targetUser.id}_${page + 1}`,
        page,
        totalPages
    );

    return {
        embeds: [embed.toJSON()],
        components: [menu.toJSON(), paginationRow.toJSON()]
    };
}

// Shifts page
async function generatePanelShifts(client, targetUser) {
    const embed = applyFooter(client, new EmbedBuilder()
        .setTitle(localize('staff-management-system', 'p-shi-title', {
            username: targetUser.username
        }))
        .setColor('Purple')
        .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }))
    );

    try {
        const Shift = client.models['staff-management-system']['StaffShift'];
        const config = getConfig(client, 'shifts') || {};
        const shifts = await Shift.findAll({
            where: {
                userId: targetUser.id,
                endTime: {[Op.not]: null},
                duration: {[Op.not]: null}
            }
        });

        const totalShifts = shifts.length;
        const totalSeconds = shifts.reduce((sum, s) => sum + (parseInt(s.duration) || 0), 0);

        const breakdown = {};
        shifts.forEach(log => {
            const t = log.type || 'Staff';
            breakdown[t] = (breakdown[t] || 0) + (parseInt(log.duration) || 0);
        });
        const breakdownStr = Object.entries(breakdown).sort((a, b) => b[1] - a[1]).map(([type, sec]) => `• ${type}: ${formatDuration(sec)}`).join('\n') || localize('staff-management-system', 'info-none');

        let quotaStr = localize('staff-management-system', 'no-quota-configured');
        const guild = client.guilds.cache.get(client.guildID);
        const member = await guild?.members.fetch(targetUser.id).catch(() => null);

        if (member && config.enableQuotas && config.quotas) {
            let bestQuota = null;
            let highestPosition = -1;
            for (const [roleId, hoursStr] of Object.entries(config.quotas)) {
                const hours = parseFloat(hoursStr);
                const role = guild.roles.cache.get(roleId);
                if (role && member.roles.cache.has(roleId) && role.position > highestPosition) {
                    highestPosition = role.position;
                    bestQuota = { hours };
                }
            }

            if (bestQuota) {
                const timeframe = config.quotaTimeframe || 'Weekly';
                const cutoff = new Date();
                if (timeframe === 'Weekly') cutoff.setDate(cutoff.getDate() - 7);
                else cutoff.setMonth(cutoff.getMonth() - 1);

                const recentShifts = await Shift.findAll({
                    where: {
                        userId: targetUser.id,
                        startTime: {[Op.gt]: cutoff},
                        endTime: {[Op.not]: null},
                        duration: {[Op.not]: null}
                    }
                });
                const recentSeconds = recentShifts.reduce((sum, s) => sum + (parseInt(s.duration) || 0), 0);
                const requiredSeconds = bestQuota.hours * 3600;
                const isMet = recentSeconds >= requiredSeconds;

                quotaStr = localize('staff-management-system', 'duty-quota-str', {
                    timeframe,
                    duration: formatDuration(recentSeconds),
                    hours: bestQuota.hours,
                    result: isMet
                        ? localize('staff-management-system', 'duty-quota-met')
                        : localize('staff-management-system', 'duty-quota-failed')
                });
            }
        }

        const allResults = await Shift.findAll({
            attributes: ['userId', [Shift.sequelize.fn('SUM', Shift.sequelize.col('duration')), 'totalDuration']],
            where: { endTime: { [Op.not]: null }, duration: { [Op.not]: null } },
            group: ['userId'],
            order: [[Shift.sequelize.literal('totalDuration'), 'DESC']]
        });

        const lbIndex = allResults.findIndex(p => p.userId === targetUser.id);
        const lbRank = lbIndex !== -1
            ? `${lbIndex + 1} / ${allResults.length}`
            : localize('staff-management-system', 'label-unranked');

        embed.setDescription(localize('staff-management-system', 'panel-shifts-desc', {
            totalShifts,
            totalSeconds: formatDuration(totalSeconds),
            lbRank,
            breakdownStr,
            quotaStr
        }));

    } catch (e) {
        client.logger.error(`[Staff Management] User panel error: ${e.stack}`);
        embed.setDescription(localize('staff-management-system', 'err-shift-data-unavailable', { error: e.message }));
    }

    const menu = ActionRowBuilder.from((await generateUserPanel(client, targetUser)).components[0]);
    menu.components[0].options.find(opt => opt.data.value === 'shifts').data.default = true;

    const historyBtnRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`duty-mgmt_hist_${targetUser.id}_1_All`)
            .setLabel(localize('staff-management-system', 'btn-view-history'))
            .setStyle(ButtonStyle.Secondary)
    );

    return {
        embeds: [embed.toJSON()],
        components: [menu.toJSON(), historyBtnRow.toJSON()]
    };
}

// Deletion page
async function generatePanelDeletion(client, targetUser) {
    const embed = applyFooter(client, new EmbedBuilder()
        .setTitle(localize('staff-management-system', 'panel-deletion-title', { tag: targetUser.username }))
        .setDescription(localize('staff-management-system', 'panel-deletion-desc', { mention: targetUser.toString() }))
        .setColor('DarkRed')
        .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }))
    );

    const menu = new StringSelectMenuBuilder()
        .setCustomId(`staff-mgmt_delete-menu_${targetUser.id}`)
        .setPlaceholder(localize('staff-management-system', 'panel-deletion-placeholder'))
        .addOptions(
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'panel-opt-back'))
                .setValue('back')
                .setEmoji('◀️'),
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'panel-opt-del-act'))
                .setValue('del_activity')
                .setEmoji('📋'),
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'panel-opt-del-inf'))
                .setValue('del_infractions')
                .setEmoji('⚠️'),
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'panel-opt-del-prom'))
                .setValue('del_promotions')
                .setEmoji('🎉'),
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'panel-opt-del-rev'))
                .setValue('del_reviews')
                .setEmoji('⭐'),
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'panel-opt-del-shifts'))
                .setValue('del_shifts')
                .setEmoji('⏱️'),
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'panel-opt-del-status'))
                .setValue('del_status')
                .setEmoji('🌙'),
            new StringSelectMenuOptionBuilder()
                .setLabel(localize('staff-management-system', 'panel-opt-del-all'))
                .setValue('del_all')
                .setEmoji('💥')
        );

    return {
        embeds: [embed.toJSON()],
        components: [new ActionRowBuilder().addComponents(menu).toJSON()]
    };
}

async function executeDataDeletion(client, targetId, dataType) {
    const models = client.models['staff-management-system'];

    if (['del_infractions', 'del_all'].includes(dataType)) {
        await models.Infraction.destroy({
            where: { userId: targetId }
        });
    }

    if (['del_promotions', 'del_all'].includes(dataType)) {
        await models.Promotion.destroy({
            where: { userId: targetId }
        });
    }

    if (['del_reviews', 'del_all'].includes(dataType)) {
        await models.StaffReview.destroy({
            where: { targetId }
        });
    }

    const profileUpdates = {};
    if (['del_shifts', 'del_all'].includes(dataType)) {
        profileUpdates.onDuty = false;
        profileUpdates.onBreak = false;
        profileUpdates.breakStartTime = null;
        profileUpdates.lastClockIn = null;
    }

    if (['del_status', 'del_all'].includes(dataType)) {
        profileUpdates.activityStatus = null;
    }

    if (dataType === 'del_all') {
        profileUpdates.customNickname = null;
        profileUpdates.customIntro = null;
        profileUpdates.isSuspended = false;
        profileUpdates.suspendedRoles = null;
    }

    if (Object.keys(profileUpdates).length > 0) {
        const profile = await models.StaffProfile.findByPk(targetId);
        if (profile) await profile.update(profileUpdates);
    }

    if (['del_activity', 'del_all'].includes(dataType)) {
        await models.ActivityCheckResponse.destroy({
            where: { userId: targetId }
        });
    }
}

module.exports = {
    generatePanelSubpage,
    generateUserPanel,
    generatePanelInfractions,
    generatePanelPromotions,
    generatePanelReviews,
    generatePanelStatus,
    generatePanelActivity,
    generatePanelShifts,
    generatePanelDeletion,
    executeDataDeletion
};
