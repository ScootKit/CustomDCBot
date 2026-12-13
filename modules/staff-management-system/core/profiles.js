/**
 * Profile management logic for the Staff Management module
 * @module staff-management-system
 * @author itskevinnn
 */

const {
    ActionRowBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    MessageFlags
} = require('discord.js');
const { embedTypeV2 } = require('../../../src/functions/helpers');
const { localize } = require('../../../src/functions/localize');
const { canViewRecordsOf } = require('./localHelpers');

async function handleProfileView(client, interaction, targetUser) {
    const config = client.configurations['staff-management-system']['profiles'];
    if (!config || !config.enableProfiles) return interaction.editReply({
        content: localize('staff-management-system', 'err-prof-dis')
    });

    if (!config.profileEmbedMessage) {
        return interaction.editReply({
            content: localize('staff-management-system', 'err-prof-cfg')
        });
    }

    const user = targetUser || interaction.user;
    if (!canViewRecordsOf(interaction, user, client)) return interaction.editReply({
        content: localize('staff-management-system', 'err-gen-no-perm')
    });
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (!member) return interaction.editReply({
        content: localize('staff-management-system', 'err-no-mem')
    });

    const restrictToStaff = config.onlyAllowStaffProfile !== false;
    if (restrictToStaff) {
        const generalConfig = client.configurations['staff-management-system']['configuration'] || {};

        const staffRoles = Array.isArray(generalConfig.staffRoles)
            ? generalConfig.staffRoles
            : (generalConfig.staffRoles
                ? [generalConfig.staffRoles]
                : []
            );
        const supRoles = Array.isArray(generalConfig.supervisorRoles)
            ? generalConfig.supervisorRoles
            : (generalConfig.supervisorRoles
                ? [generalConfig.supervisorRoles]
                : []
            );
        const mgmtRoles = Array.isArray(generalConfig.managementRoles)
            ? generalConfig.managementRoles
            : (generalConfig.managementRoles
                ? [generalConfig.managementRoles]
                : []
            );

        const allStaffRoles = [...staffRoles, ...supRoles, ...mgmtRoles];
        const isAdmin = member.permissions.has('Administrator');
        const isStaff = allStaffRoles.length > 0 && member.roles.cache.some(r => allStaffRoles.includes(r.id));

        if (!isAdmin && !isStaff) {
            if (user.id === interaction.user.id) {
                return interaction.editReply({
                    content: localize('staff-management-system', 'err-prof-no-own')
                });
            } else {
                return interaction.editReply({
                    content: localize('staff-management-system', 'err-prof-no-tgt')
                });
            }
        }
    }

    const Profile = client.models['staff-management-system']['StaffProfile'];
    const Review = client.models['staff-management-system']['StaffReview'];

    const [profile] = await Profile.findOrCreate({
        where: {userId: user.id}
    });

    const reviewsConfig = client.configurations['staff-management-system']['reviews'];
    const reviewsEnabled = reviewsConfig && reviewsConfig.enableReviews;

    let ratingDisplay = localize('staff-management-system', 'rev-dis-text');
    if (reviewsEnabled) {
        let avgRatingText = localize('staff-management-system', 'rev-no-rate');
        const allReviews = await Review.findAll({
            where: {targetId: user.id},
            attributes: ['stars']
        });
        if (allReviews.length > 0) {
            avgRatingText = (allReviews.reduce((a, b) => a + b.stars, 0) / allReviews.length).toFixed(1);
        }
        ratingDisplay = `⭐ ${avgRatingText}`;
    }

    let discordStatus = localize('staff-management-system', 'stat-offl');
    if (member.presence) {
        switch (member.presence.status) {
            case 'online': discordStatus = localize('staff-management-system', 'stat-onl'); break;
            case 'idle': discordStatus = localize('staff-management-system', 'stat-idl'); break;
            case 'dnd': discordStatus = localize('staff-management-system', 'stat-dnd'); break;
            case 'offline': discordStatus = localize('staff-management-system', 'stat-offl'); break;
        }
    }

    const statusLines = [discordStatus];
    if (profile.onDuty) statusLines.push(localize('staff-management-system', 'stat-prof-ond'));
    if (profile.activityStatus === 'LOA') statusLines.push(localize('staff-management-system', 'stat-prof-loa'));
    if (profile.activityStatus === 'RA') statusLines.push(localize('staff-management-system', 'stat-prof-ra'));

    const introText = profile.customIntro || localize('staff-management-system', 'prof-no-intro');
    const nicknameText = profile.customNickname || user.username;

    const placeholders = {
        '%user-mention%': user.toString(),
        '%username%': user.username,
        '%nickname%': nicknameText,
        '%intro%': introText,
        '%status%': statusLines.join('\n'),
        '%rating%': ratingDisplay,
        '%avatar%': user.displayAvatarURL({
            dynamic: true,
            format: 'png',
            size: 1024
        }) || ''
    };

    const embedTemplate = config.profileEmbedMessage;
    const msgOpts = await embedTypeV2(embedTemplate, placeholders);

    if (!msgOpts) {
        return interaction.editReply({
            content: localize('staff-management-system', 'err-prof-empty')
        });
    }

    await interaction.editReply(msgOpts);
}

async function handleProfileEdit(client, interaction) {
    const config = client.configurations['staff-management-system']['profiles'];
    if (!config || !config.enableProfiles) return interaction.reply({
        content: localize('staff-management-system', 'err-prof-dis'),
        flags: MessageFlags.Ephemeral
    });

    const restrictToStaff = config.onlyAllowStaffProfile !== false;
    if (restrictToStaff) {
        const generalConfig = client.configurations['staff-management-system']['configuration'] || {};

        const staffRoles = Array.isArray(generalConfig.staffRoles)
            ? generalConfig.staffRoles
            : (generalConfig.staffRoles
                ? [generalConfig.staffRoles]
                : []
            );
        const supRoles = Array.isArray(generalConfig.supervisorRoles)
            ? generalConfig.supervisorRoles
            : (generalConfig.supervisorRoles
                ? [generalConfig.supervisorRoles]
                : []
            );
        const mgmtRoles = Array.isArray(generalConfig.managementRoles)
            ? generalConfig.managementRoles
            : (generalConfig.managementRoles
                ? [generalConfig.managementRoles]
                : []
            );

        const allStaffRoles = [
            ...staffRoles,
            ...supRoles,
            ...mgmtRoles
        ];

        const isAdmin = interaction.member.permissions.has('Administrator');
        const hasStaffRole = allStaffRoles.length > 0 && interaction.member.roles.cache.some(r => allStaffRoles.includes(r.id));

        if (!isAdmin && !hasStaffRole) {
            return interaction.reply({
                content: localize('staff-management-system', 'err-prof-perm'),
                flags: MessageFlags.Ephemeral
            });
        }
    }

    const Profile = client.models['staff-management-system']['StaffProfile'];
    const profile = await Profile.findByPk(interaction.user.id);

    const modal = new ModalBuilder()
        .setCustomId(`staff-mgmt_profile-edit`)
        .setTitle(localize('staff-management-system', 'prof-edit-title'));

    modal.addComponents(
        new ActionRowBuilder()
            .addComponents(
                new TextInputBuilder()
                    .setCustomId('nickname')
                    .setLabel(localize('staff-management-system', 'prof-edit-nick'))
                    .setStyle(TextInputStyle.Short)
                    .setRequired(false)
                    .setValue(profile?.customNickname || '')
            ),
        new ActionRowBuilder().addComponents(
            new TextInputBuilder()
                .setCustomId('intro')
                .setLabel(localize('staff-management-system', 'prof-edit-intro'))
                .setStyle(TextInputStyle.Paragraph)
                .setRequired(false)
                .setValue(profile?.customIntro || '')
        )
    );

    return interaction.showModal(modal);
}

async function handleProfileAdminWipe(client, interaction, targetUser) {
    const profilesConfig = client.configurations['staff-management-system']['profiles'];
    const generalConfig = client.configurations['staff-management-system']['configuration'] || {};

    if (!profilesConfig || !profilesConfig.enableProfiles) {
        return interaction.editReply({
            content: localize('staff-management-system', 'err-prof-dis')
        });
    }

    const mRoles = Array.isArray(generalConfig.managementRoles)
        ? generalConfig.managementRoles
        : (generalConfig.managementRoles
            ? [generalConfig.managementRoles]
            : []
        );
    const sRoles = Array.isArray(generalConfig.supervisorRoles)
        ? generalConfig.supervisorRoles
        : (generalConfig.supervisorRoles
            ? [generalConfig.supervisorRoles]
            : []
        );

    const requiredRoles = profilesConfig.managePermission === 'Management'
        ? mRoles
        : [...sRoles, ...mRoles];

    const isAdmin = interaction.member.permissions.has('Administrator');
    const hasRequiredRole = requiredRoles.length > 0 && interaction.member.roles.cache.some(r => requiredRoles.includes(r.id));

    if (!isAdmin && !hasRequiredRole) {
        return interaction.editReply({
            content: localize('staff-management-system', 'err-no-perm')
        });
    }

    const Profile = client.models['staff-management-system']['StaffProfile'];
    await Profile.update({
        customNickname: null,
        customIntro: null
    },
    {
        where: {userId: targetUser.id}
    });

    await interaction.editReply({
        content: localize('staff-management-system', 'succ-prof-wipe', {u: targetUser.username})
    });
}

module.exports = {
    handleProfileView,
    handleProfileEdit,
    handleProfileAdminWipe
};
