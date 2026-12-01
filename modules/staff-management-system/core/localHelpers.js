/**
 * Local utility helpers for the Staff Management module
 * @module staff-management-system
 * @author itskevinnn
 */

const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle
} = require('discord.js');
const { safeSetFooter } = require('../../../src/functions/helpers');
const { localize } = require('../../../src/functions/localize');

const getConfig = (client, file) => client.configurations['staff-management-system'][file];

const getSafeChannelId = (val) => (Array.isArray(val) && val.length > 0
    ? val[0]
    : (typeof val === 'string'
        ? val
        : null
    ));

const parseDurationToDays = (input) => {
    if (!input) return null;
    const match = input.toString().match(/^(\d+)([dDwWmM])?$/);
    if (!match) return null;
    const value = parseInt(match[1], 10);
    const unit = match[2]?.toLowerCase() || 'd';
    return unit === 'm'
        ? value * 30
        : (unit === 'w'
            ? value * 7
            : value
        );
};

const applyFooter = (client, embed) => {
    safeSetFooter(embed, client);
    if (!(client.strings && client.strings.disableFooterTimestamp)) {
        embed.setTimestamp();
    }
    return embed;
};

const formatRoleMentions = (roles) => {
    const roleIds = Array.isArray(roles)
        ? roles
        : (roles ? [roles] : []);

    return roleIds.map(roleId => `<@&${roleId}>`).join(' ');
};

function checkStaffPermissions(member, config, level = 'staff') {
    if (!member) return false;
    if (member.permissions?.has('Administrator')) return true;

    const roleMap = {
        staff: [
            ...(config?.staffRoles || []),
            ...(config?.supervisorRoles || []),
            ...(config?.managementRoles || [])
        ],
        supervisor: [
            ...(config?.supervisorRoles || []),
            ...(config?.managementRoles || [])
        ],
        management: [
            ...(config?.managementRoles || [])
        ]
    };

    const allowedRoles = roleMap[level] || roleMap.staff;
    return member.roles?.cache?.some(role => allowedRoles.includes(role.id)) || false;
}

const buildPaginationRow = (backId, countId, nextId, page, totalPages) => {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(backId)
            .setLabel(localize('helpers', 'back'))
            .setStyle(ButtonStyle.Primary)
            .setDisabled(page <= 1),
        new ButtonBuilder()
            .setCustomId(countId)
            .setLabel(`${page}/${totalPages}`)
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(true),
        new ButtonBuilder()
            .setCustomId(nextId)
            .setLabel(localize('helpers', 'next'))
            .setStyle(ButtonStyle.Primary)
            .setDisabled(page >= totalPages)
    );
};

function formatDuration(seconds) {
    if (!seconds || seconds <= 0) return localize('staff-management-system', 'time-zero');
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    const parts = [];
    if (h > 0) parts.push(`${h} ${localize('staff-management-system', h !== 1
        ? 'time-hours'
        : 'time-hour'
    )}`);
    if (m > 0) parts.push(`${m} ${localize('staff-management-system', m !== 1
        ? 'time-mins'
        : 'time-min'
    )}`);
    if (s > 0) parts.push(`${s} ${localize('staff-management-system', s !== 1
        ? 'time-secs'
        : 'time-sec'
    )}`);
    return parts.join(', ') || localize('staff-management-system', 'time-zero');
}

function getIsoWeekNumber(date = new Date()) {
    const tmp = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const day = tmp.getUTCDay() || 7;

    tmp.setUTCDate(tmp.getUTCDate() + 4 - day);

    const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
    return Math.ceil((((tmp - yearStart) / 86400000) + 1) / 7);
}

module.exports = {
    getConfig,
    getSafeChannelId,
    parseDurationToDays,
    applyFooter,
    formatRoleMentions,
    checkStaffPermissions,
    buildPaginationRow,
    formatDuration,
    getIsoWeekNumber
};
