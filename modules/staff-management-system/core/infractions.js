/**
 * Infractions and suspensions logic for the Staff Management module
 * @module staff-management-system
 * @author itskevinnn
 */

const { EmbedBuilder, MessageFlags } = require('discord.js');
const { embedTypeV2, embedTypeUntrusted, dateToDiscordTimestamp } = require('../../../src/functions/helpers');
const { localize } = require('../../../src/functions/localize');
const {
    getConfig,
    getSafeChannelId,
    parseDurationToDays,
    applyFooter,
    checkStaffPermissions,
    buildPaginationRow
} = require('./localHelpers');

// ---------- Infractions ----------
async function issueInfraction(client, interaction, targetMember, type, reason, expiryInput) {
    await interaction.deferReply({ephemeral: true});
    const config = getConfig(client, 'infractions');
    if (!config?.enableInfractions) return interaction.editReply({
        content: localize('staff-management-system', 'err-feat-disabled', {feature: 'Infractions'})
    });

    const generalConfig = getConfig(client, 'configuration');
    const canInfract = checkStaffPermissions(interaction.member, generalConfig, 'supervisor');
    if (!canInfract) return interaction.editReply({
        content: localize('staff-management-system', 'err-gen-no-perm')
    });

    if (targetMember.id === interaction.user.id) {
        return interaction.editReply({
            content: localize('staff-management-system', 'err-self-infract')
        });
    }

    if (type.toLowerCase() === 'suspension') {
        return interaction.editReply({
            content: localize('staff-management-system', 'err-use-susp')
        });
    }

    let expiresAt = null;
    if (expiryInput) {
        const days = parseDurationToDays(expiryInput);
        if (!days) return interaction.editReply({
            content: localize('staff-management-system', 'err-inv-dur')
        });
        expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    }

    const record = await client.models['staff-management-system']['Infraction'].create({
        userId: targetMember.id,
        issuerId: interaction.user.id,
        type, reason, expiresAt,
        active: true
    });

    const placeholders = {
        '%user%': targetMember.user.toString(),
        '%user-avatar%': targetMember.user.displayAvatarURL({
            dynamic: true,
            format: 'png',
            size: 1024
        }) || '',
        '%issuer-mention%': interaction.user.toString(),
        '%issuer-name%': interaction.user.username,
        '%issuer-avatar%': interaction.user.displayAvatarURL({
            dynamic: true,
            format: 'png',
            size: 1024
        }) || '',
        '%type%': type,
        '%reason%': reason,
        '%case-id%': record.caseId.toString(),
        '%end-date%': expiresAt
            ? dateToDiscordTimestamp(expiresAt, 'F')
            : localize('staff-management-system', 'label-never')
    };

    const channelId = getSafeChannelId(config.infractionLogChannel);
    if (channelId) {
        const channel = await interaction.guild.channels.fetch(channelId).catch(() => null);
        if (channel) {
            const template = config.infractionMessage;

            if (template && template.embeds && !template._schema) template._schema = 'v3';
            const msgOpts = await embedTypeUntrusted(template, placeholders, ['%reason%']);
            if (msgOpts?.content?.trim() === '') delete msgOpts.content;

            if (msgOpts?.embeds?.length > 0) {
                const parsedEmbed = EmbedBuilder.from(msgOpts.embeds[0]);
                applyFooter(client, parsedEmbed);
                msgOpts.embeds[0] = parsedEmbed.toJSON();
            }

            const sentMsg = await channel.send(msgOpts).catch(() => {});
            if (sentMsg) await record.update({ messageUrl: sentMsg.url });
        }
    }

    if (config.dmInfractedUser && config.infractionDmMessage) {
        const dmTemplate = config.infractionDmMessage;
        if (dmTemplate && dmTemplate.embeds && !dmTemplate._schema) dmTemplate._schema = 'v3';
        const dmOpts = await embedTypeV2(dmTemplate, placeholders);
        if (dmOpts?.content?.trim() === '') delete dmOpts.content;

        if (dmOpts) {
            try {
                await targetMember.user.send(dmOpts);
            } catch (e) {
                client.logger.warn(localize('staff-management-system', 'log-infract-dm-fail', {
                    user: targetMember.user.tag,
                    error: e.message
                }));
            }
        }
    }

    await interaction.editReply({
        content: localize('staff-management-system', 'succ-infract', {
            type,
            caseId: record.caseId,
            user: targetMember.user.tag
        })
    });
}

// ---------- Suspensions ----------
async function issueSuspension(client, interaction, targetMember, durationInput, reason) {
    await interaction.deferReply({ephemeral: true});
    const config = getConfig(client, 'infractions');
    if (!config?.enableInfractions) return interaction.editReply({
        content: localize('staff-management-system', 'err-feat-disabled', {
            feature: 'Infractions'
        })
    });

    if (!config?.enableSuspensions) return interaction.editReply({
        content: localize('staff-management-system', 'err-feat-disabled', {
            feature: 'Suspensions'
        })
    });

    const generalConfig = getConfig(client, 'configuration');
    const canSuspend = checkStaffPermissions(interaction.member, generalConfig, 'supervisor');
    if (!canSuspend) return interaction.editReply({
        content: localize('staff-management-system', 'err-gen-no-perm')
    });

    if (targetMember.id === interaction.user.id) {
        return interaction.editReply({
            content: localize('staff-management-system', 'err-self-infract')
        });
    }

    const durationDays = parseDurationToDays(durationInput);
    if (!durationDays) return interaction.editReply({
        content: localize('staff-management-system', 'err-inv-dur')
    });

    const expiresAt = new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000);
    const durationString = `${durationDays} ${localize('staff-management-system', 'label-days')}`;

    let rolesToRemove = [];
    const hierarchyRole = interaction.guild.roles.cache.get(config.suspensionHierarchyRole);
    if (hierarchyRole) {
        rolesToRemove = targetMember.roles.cache
            .filter(r => r.position >= hierarchyRole.position && r.id !== interaction.guild.id && !r.managed)
            .map(r => r.id);

        if (rolesToRemove.length) {
            await targetMember.roles.remove(rolesToRemove).catch(() => {});
        }
    }

    await client.models['staff-management-system']['StaffProfile'].upsert({
        userId: targetMember.id,
        isSuspended: true,
        suspendedRoles: JSON.stringify(rolesToRemove)
    });
    if (config.suspensionRole) await targetMember.roles.add(config.suspensionRole).catch(() => {});

    const record = await client.models['staff-management-system']['Infraction'].create({
        userId: targetMember.id,
        issuerId: interaction.user.id,
        type: 'Suspension',
        reason, durationDays, expiresAt,
        active: true
    });

    const placeholders = {
        '%user%': targetMember.user.toString(),
        '%user-avatar%': targetMember.user.displayAvatarURL({
            dynamic: true,
            format: 'png',
            size: 1024
        }) || '',
        '%issuer-mention%': interaction.user.toString(),
        '%issuer-name%': interaction.user.username,
        '%issuer-avatar%': interaction.user.displayAvatarURL({
            dynamic: true,
            format: 'png',
            size: 1024
        }) || '',
        '%duration%': durationString,
        '%reason%': reason,
        '%case-id%': record.caseId.toString(),
        '%end-date%': dateToDiscordTimestamp(expiresAt, 'F')
    };

    const channelId = getSafeChannelId(config.infractionLogChannel);
    if (channelId) {
        const channel = await interaction.guild.channels.fetch(channelId).catch(() => null);
        if (channel) {
            const template = config.suspensionMessage;

            if (template && template.embeds && !template._schema) template._schema = 'v3';
            const msgOpts = await embedTypeUntrusted(template, placeholders, ['%reason%']);
            if (msgOpts?.content?.trim() === '') delete msgOpts.content;

            if (msgOpts?.embeds?.length > 0) {
                const parsedEmbed = EmbedBuilder.from(msgOpts.embeds[0]);
                applyFooter(client, parsedEmbed);
                msgOpts.embeds[0] = parsedEmbed.toJSON();
            }

            const sentMsg = await channel.send(msgOpts).catch(() => {});
            if (sentMsg) await record.update({ messageUrl: sentMsg.url });
        }
    }

    if (config.dmInfractedUser && config.suspensionDmMessage) {
        const dmTemplate = config.suspensionDmMessage;

        if (dmTemplate && dmTemplate.embeds && !dmTemplate._schema) dmTemplate._schema = 'v3';
        const dmOpts = await embedTypeV2(dmTemplate, placeholders);
        if (dmOpts?.content?.trim() === '') delete dmOpts.content;

        if (dmOpts) {
            try {
                await targetMember.user.send(dmOpts);
            } catch (e) {
                client.logger.warn(localize('staff-management-system', 'log-susp-dm-fail', {
                    user: targetMember.user.tag,
                    error: e.message
                }));
            }
        }
    }

    await interaction.editReply({
        content: localize('staff-management-system', 'succ-susp', {
            caseId: record.caseId,
            user: targetMember.user.tag,
            duration: durationString
        })
    });
}

async function resolveInfractionReference(client, reference) {
    const Infraction = client.models['staff-management-system']['Infraction'];
    const value = reference?.trim();

    if (!value) return null;

    if ((/^\d+$/).test(value)) {
        return await Infraction.findByPk(parseInt(value, 10));
    }

    try {
        const parsed = new URL(value);
        const validHosts = ['discord.com', 'canary.discord.com', 'ptb.discord.com'];

        if (!validHosts.includes(parsed.hostname)) return null;

        const parts = parsed.pathname.split('/').filter(Boolean);
        if (parts.length !== 4 || parts[0] !== 'channels') return null;

        return await Infraction.findOne({
            where: {messageUrl: value}
        });
    } catch (e) {
        return null;
    }
}

// ----- Infractions voiding -----
async function voidInfraction(client, interaction, reference) {
    await interaction.deferReply({ephemeral: true});
    const config = getConfig(client, 'infractions');
    if (!config?.enableInfractions) return interaction.editReply({
        content: localize('staff-management-system', 'err-feat-disabled', {
            feature: 'Infractions'
        })
    });

    const canManage = checkStaffPermissions(interaction.member, getConfig(client, 'configuration'), 'supervisor');
    if (!canManage) return interaction.editReply({
        content: localize('staff-management-system', 'err-gen-no-perm')
    });

    const record = await resolveInfractionReference(client, reference);
    if (!record) {
        return interaction.editReply({
            content: localize('staff-management-system', 'err-no-case-ref', {reference})
        });
    }
    if (!record.active) {
        return interaction.editReply({
            content: localize('staff-management-system', 'err-case-inact', {caseId: record.caseId})
        });
    }

    if (record.type.toLowerCase() === 'suspension') {
        const Profile = client.models['staff-management-system']['StaffProfile'];
        const profile = await Profile.findOne({
            where: {userId: record.userId}
        });
        const member = await interaction.guild.members.fetch(record.userId).catch(() => null);

        if (member && profile && profile.isSuspended) {
            try {
                const rolesToRestore = JSON.parse(profile.suspendedRoles || '[]');
                if (rolesToRestore.length > 0) await member.roles.add(rolesToRestore);
                if (config.suspensionRole) await member.roles.remove(config.suspensionRole);
                await profile.update({ isSuspended: false, suspendedRoles: JSON.stringify([]) });
            } catch (e) {
                return interaction.editReply({
                    content: localize('staff-management-system', 'succ-void-fail', {caseId: record.caseId})
                });
            }
        }
    }
    await record.update({active: false});
    await interaction.editReply({
        content: localize('staff-management-system', 'succ-void', {caseId: record.caseId})
    });
}

// ----- Generates infractions history embed -----
async function generateInfractionHistoryResponse(client, targetUser, page = 1) {
    const limit = 5;
    const offset = (page - 1) * limit;
    const {count, rows} = await client.models['staff-management-system']['Infraction'].findAndCountAll({
        where: {userId: targetUser.id},
        order: [['createdAt', 'DESC']],
        limit, offset
    });

    if (count === 0) return {
        content: localize('staff-management-system', 'info-clean-rec', {
            username: targetUser.username
        }),
        flags: MessageFlags.Ephemeral
    };

    const totalPages = Math.ceil(count / limit) || 1;
    const embed = applyFooter(client, new EmbedBuilder()
        .setTitle(localize('staff-management-system', 'rec-title', { username: targetUser.username }))
        .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }))
        .setColor('Red')
    );

    const desc = rows.map(r => {
        const link = r.messageUrl
            ? ` • [Jump](${r.messageUrl})`
            : '';
        const statusIcon = r.active
            ? '🔴'
            : localize('staff-management-system', 'icon-voided');
        const expiry = r.expiresAt
            ? `\n**${localize('staff-management-system', 'label-exp')}:** ${dateToDiscordTimestamp(r.expiresAt, 'R')}`
            : '';

        return `**${statusIcon} ${localize('staff-management-system', 'label-case')} #${r.caseId} - ${r.type}**\n**${localize('staff-management-system', 'label-date')}:** ${dateToDiscordTimestamp(r.createdAt, 'f')}\n**${localize('staff-management-system', 'label-iss')}:** <@${r.issuerId}>\n**${localize('staff-management-system', 'general-rsn')}:** ${r.reason}${expiry}${link}`;
    }).join('\n\n');

    embed.setDescription(desc);
    embed.addFields({name: '\u200b', value: localize('staff-management-system', 'page-count', {
        page,
        total: totalPages
    }) });

    const row = buildPaginationRow(
        `staff-mgmt_inf-hist_${targetUser.id}_${page - 1}`,
        'inf_hist_count',
        `staff-mgmt_inf-hist_${targetUser.id}_${page + 1}`,
        page,
        totalPages
    );

    return { embeds: [embed.toJSON()], components: [row.toJSON()] };
}

// ----- Gets infraction history -----
async function getInfractionHistory(client, interaction, targetUser) {
    await interaction.deferReply({ephemeral: true});
    const response = await generateInfractionHistoryResponse(client, targetUser, 1);
    if (response.content && response.content.startsWith('ℹ️')) return interaction.editReply(response);
    await interaction.editReply({
        ...response
    });
}

module.exports = {
    issueInfraction,
    issueSuspension,
    resolveInfractionReference,
    voidInfraction,
    generateInfractionHistoryResponse,
    getInfractionHistory
};
