/**
 * Promotions logic for the Staff Management module
 * @module staff-management-system
 * @author itskevinnn
 */

const { EmbedBuilder, MessageFlags } = require('discord.js');
const { embedTypeV2, embedTypeUntrusted, dateToDiscordTimestamp } = require('../../../src/functions/helpers');
const { localize } = require('../../../src/functions/localize');
const {
    getConfig,
    getSafeChannelId,
    applyFooter,
    checkStaffPermissions,
    buildPaginationRow
} = require('./localHelpers');

// ---------- Promotions ----------
async function promoteUser(client, interaction, targetMember, newRole, reason) {
    await interaction.deferReply({ephemeral: true});
    const config = getConfig(client, 'promotions');
    if (!config?.enablePromotions) return interaction.editReply({
        content: localize('staff-management-system', 'err-feat-disabled', {feature: 'Promotions'})
    });

    const generalConfig = getConfig(client, 'configuration');
    const canPromote = checkStaffPermissions(interaction.member, generalConfig, 'supervisor');
    if (!canPromote) return interaction.editReply({
        content: localize('staff-management-system', 'err-gen-no-perm')
    });

    if (targetMember.id === interaction.user.id) {
        return interaction.editReply({
            content: localize('staff-management-system', 'err-self-promo')
        });
    }

    const finalReason = reason && reason.trim() !== ''
        ? reason
        : localize('staff-management-system', 'none-provided');
    const channelOverride = interaction.options.getChannel('channel');

    if (config.autoAddRole) {
        if (interaction.guild.members.me.roles.highest.position <= newRole.position) {
            return interaction.editReply({
                content: localize('staff-management-system', 'err-role-hier')
            });
        }
        try {
            await targetMember.roles.add(newRole);
        } catch (e) {
            return interaction.editReply({
                content: localize('staff-management-system', 'err-add-role', {e: e.message})
            });
        }
    }

    const record = await client.models['staff-management-system']['Promotion'].create({
        userId: targetMember.id,
        issuerId: interaction.user.id,
        newRole: newRole.id,
        reason: finalReason
    });

    const placeholders = {
        '%user-mention%': targetMember.user.toString(),
        '%new-role-name%': newRole.name,
        '%new-role-mention%': newRole.toString(),
        '%promoter-mention%': interaction.user.toString(),
        '%promoter-name%': interaction.user.username,
        '%reason%': finalReason,
        '%user-avatar%': targetMember.user.displayAvatarURL({
            dynamic: true,
            format: 'png',
            size: 1024
        }) || '',
        '%promoter-avatar%': interaction.user.displayAvatarURL({
            dynamic: true,
            format: 'png',
            size: 1024
        }) || ''
    };

    const targetChannelId = channelOverride
        ? channelOverride.id
        : getSafeChannelId(config.promotionsChannel);

    if (targetChannelId) {
        const channel = await interaction.guild.channels.fetch(targetChannelId).catch(() => null);
        if (channel) {
            let embedTemplate = config.promotionMessage;
            if (typeof embedTemplate === 'string') {
                try {
                    embedTemplate = JSON.parse(embedTemplate);
                } catch (e) {
                }
            } else if (typeof embedTemplate === 'object') {
                embedTemplate = JSON.parse(JSON.stringify(embedTemplate));
            }

            if (embedTemplate && embedTemplate.embeds && !embedTemplate._schema) embedTemplate._schema = 'v3';
            const msgOpts = await embedTypeUntrusted(embedTemplate, placeholders, ['%reason%']);
            if (msgOpts?.content?.trim() === '') delete msgOpts.content;

            if (msgOpts.embeds && msgOpts.embeds.length > 0) {
                const parsedEmbed = EmbedBuilder.from(msgOpts.embeds[0]);
                applyFooter(client, parsedEmbed);
                msgOpts.embeds[0] = parsedEmbed.toJSON();
            }

            const sentMessage = await channel
                .send(msgOpts)
                .catch(e => {
                    client.logger.error(localize('staff-management-system', 'log-promo-msg-error', {
                        e: e.message
                    }));
                    return null;
                });

            if (sentMessage) await record.update({messageUrl: sentMessage.url});
        }
    }

    if (config.dmPromotedUser && config.promotionDmMessage) {
        const dmTemplate = config.promotionDmMessage;

        if (dmTemplate && dmTemplate.embeds && !dmTemplate._schema) dmTemplate._schema = 'v3';
        const dmOpts = await embedTypeV2(dmTemplate, placeholders);
        if (dmOpts?.content?.trim() === '') delete dmOpts.content;

        if (dmOpts) {
            try {
                await targetMember.user.send(dmOpts);
            } catch (e) {
                client.logger.warn(localize('staff-management-system', 'log-promo-dm-fail', {
                    user: targetMember.user.tag,
                    error: e.message
                }));
            }
        }
    }

    await interaction.editReply({
        content: localize('staff-management-system', 'succ-promo', {
            user: targetMember.user.tag,
            role: newRole.name
        })
    });
}

// ----- Generates promotion history & embed -----
async function generatePromotionHistoryResponse(client, targetUser, page = 1) {
    const Promotion = client.models['staff-management-system']['Promotion'];
    const limit = 5;
    const offset = (page - 1) * limit;

    const {count, rows} = await Promotion.findAndCountAll({
        where: {
            userId: targetUser.id
        },
        order: [['createdAt', 'DESC']],
        limit,
        offset
    });
    if (count === 0) return {
        content: localize('staff-management-system', 'info-no-promo', {username: targetUser.username}),
        flags: MessageFlags.Ephemeral
    };

    const totalPages = Math.ceil(count / limit) || 1;
    const embed = applyFooter(client, new EmbedBuilder()
        .setTitle(localize('staff-management-system', 'prom-hist-title', { username: targetUser.username }))
        .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }))
        .setColor('Gold')
    );

    const desc = rows.map((r, i) => {
        const link = r.messageUrl ? ` • [Jump](${r.messageUrl})` : '';
        return `**${offset + i + 1}. ${dateToDiscordTimestamp(r.createdAt, 'F')}**\n**${localize('staff-management-system', 'label-role')}:** <@&${r.newRole}>\n**${localize('staff-management-system', 'label-prom-by')}:** <@${r.issuerId}>\n**${localize('staff-management-system', 'general-rsn')}:** ${r.reason}${link}`;
    }).join('\n\n');

    embed.setDescription(desc);
    embed.addFields({ name: '\u200b', value: localize('staff-management-system', 'page-count', { page, total: totalPages }) });

    const row = buildPaginationRow(
        `staff-mgmt_prom-hist_${targetUser.id}_${page - 1}`,
        'prom_hist_count',
        `staff-mgmt_prom-hist_${targetUser.id}_${page + 1}`,
        page,
        totalPages
    );

    return {
        embeds: [embed.toJSON()],
        components: [row.toJSON()]
    };
}

async function getPromotionHistory(client, interaction, targetUser) {
    await interaction.deferReply({ephemeral: true});
    const response = await generatePromotionHistoryResponse(client, targetUser, 1);
    if (response.content && response.content.startsWith('ℹ️')) return interaction.editReply(response);

    await interaction.editReply({
        ...response
    });
}

module.exports = {
    promoteUser,
    generatePromotionHistoryResponse,
    getPromotionHistory
};
