/**
 * Reviews logic for the Staff Management module
 * @module staff-management-system
 * @author itskevinnn
 */

const { EmbedBuilder, MessageFlags } = require('discord.js');
const { embedTypeUntrusted } = require('../../../src/functions/helpers');
const { localize } = require('../../../src/functions/localize');
const {
    getConfig,
    getSafeChannelId,
    applyFooter,
    buildPaginationRow
} = require('./localHelpers');

// ---------- Reviews ----------
async function submitReview(client, interaction, targetUser, stars, comment) {
    await interaction.deferReply({ephemeral: true});
    const config = getConfig(client, 'reviews');
    if (!config?.enableReviews) return interaction.editReply({
        content: localize('staff-management-system', 'err-feat-disabled', {
            feature: 'Reviews'
        })
    });

    const targetMember = await interaction.guild.members.fetch(targetUser.id).catch(() => null);
    if (!targetMember) return interaction.editReply({
        content: localize('staff-management-system', 'err-not-mem')
    });
    if (!config.allowSelfRating && targetUser.id === interaction.user.id) return interaction.editReply({
        content: localize('staff-management-system', 'err-self-rate')
    });

    if (config.onlyAllowStaffReview !== false) {
        const generalConfig = getConfig(client, 'configuration') || {};
        const staffRoles = Array.isArray(generalConfig.staffRoles)
            ? generalConfig.staffRoles
            : (generalConfig.staffRoles ? [generalConfig.staffRoles] : []);

        const hasStaffRole = staffRoles.length > 0 && targetMember.roles.cache.some(role => staffRoles.includes(role.id)
        );

        if (!hasStaffRole) {
            return interaction.editReply({
                content: localize('staff-management-system', 'err-staff-rate')
            });
        }
    }

    const review = await client.models['staff-management-system']['StaffReview'].create({
        targetId: targetUser.id,
        authorId: interaction.user.id,
        stars,
        comment
    });
    const channelId = getSafeChannelId(config.reviewLogChannel);

    if (channelId) {
        const channel = interaction.guild.channels.cache.get(channelId);
        if (channel) {
            const msgOpts = await embedTypeUntrusted(config.ratingMessage, {
                '%staff-mention%': targetUser.toString(),
                '%reviewer-mention%': interaction.user.toString(),
                '%stars%': '⭐'.repeat(stars),
                '%rating%': stars.toString(),
                '%comment%': comment,
                '%staff-avatar%': targetUser.displayAvatarURL({dynamic: true}),
                '%reviewer-avatar%': interaction.user.displayAvatarURL({dynamic: true})
            }, ['%comment%']);
            if (msgOpts?.content?.trim() === '') delete msgOpts.content;
            const sentMessage = await channel.send(msgOpts).catch(() => {});
            if (sentMessage) await review.update({ messageUrl: sentMessage.url });
        }
    }
    await interaction.editReply({
        content: localize('staff-management-system', 'succ-review', {
            tag: targetUser.tag,
            stars
        })
    });
}

async function generateReviewHistoryResponse(client, targetUser, page = 1) {
    if (!getConfig(client, 'reviews')?.enableReviews) return {
        content: localize('staff-management-system', 'err-feat-disabled', {
            feature: 'Reviews'
        }),
        flags: MessageFlags.Ephemeral
    };

    const limit = 8;
    const offset = (page - 1) * limit;
    const Review = client.models['staff-management-system']['StaffReview'];

    const {count, rows} = await Review.findAndCountAll({
        where: {targetId: targetUser.id},
        order: [['createdAt', 'DESC']],
        limit,
        offset
    });
    const allReviews = await Review.findAll({
        where: {targetId: targetUser.id},
        attributes: ['stars']
    });
    const avg = allReviews.length
        ? (allReviews.reduce((a, b) => a + b.stars, 0) / allReviews.length).toFixed(1)
        : 0;

    const embed = applyFooter(client, new EmbedBuilder()
        .setTitle(localize('staff-management-system', 'rev-title', { username: targetUser.username }))
        .setColor('Gold')
        .setDescription(localize('staff-management-system', 'rev-desc', { avg, count: allReviews.length }))
        .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }))
    );

    embed.addFields({name: localize('staff-management-system', 'label-hist'),
        value: rows.length > 0
            ? rows.map(r => `**${'⭐'.repeat(r.stars)}** ${localize('staff-management-system', 'label-by')} <@${r.authorId}>${r.messageUrl
                ? ` • [Jump](${r.messageUrl})`
                : ''}\n"${r.comment}"`).join('\n\n')
            : localize('staff-management-system', 'p-no-hist') });

    const row = buildPaginationRow(
        `staff-mgmt_rev-page_${targetUser.id}_${page - 1}`,
        'page_count_disabled',
        `staff-mgmt_rev-page_${targetUser.id}_${page + 1}`,
        page,
        Math.ceil(count / limit) || 1
    );
    return {
        embeds: [embed.toJSON()],
        components: [row.toJSON()]
    };
}

async function getReviewHistory(client, interaction, targetUser) {
    await interaction.deferReply({ephemeral: true});
    const response = await generateReviewHistoryResponse(client, targetUser, 1);
    if (response.content && response.content.startsWith('❌')) return interaction.editReply(response);

    await interaction.editReply({
        ...response
    });
}

module.exports = {
    submitReview,
    generateReviewHistoryResponse,
    getReviewHistory
};
