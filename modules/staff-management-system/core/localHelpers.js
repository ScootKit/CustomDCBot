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

/**
 * Whether the invoker may view the records of a target: supervisors for anyone, everybody for themselves
 * @param {Object} i Interaction
 * @param {Object} user Target user
 * @param {Object} [client] Client, the interaction's by default
 * @returns {boolean}
 */
function canViewRecordsOf(i, user, client = i.client) {
    if (user && user.id === i.user.id) return true;
    return checkStaffPermissions(i.member, getConfig(client, 'configuration'), 'supervisor');
}

/**
 * Splits items into embed fields that stay within Discord's 1024-character value limit
 * @param {string} name Field name, repeated with a continuation marker on later fields
 * @param {string[]} items Items to distribute
 * @param {string} [separator='\n'] Text placed between items
 * @returns {{name: string, value: string}[]}
 */
function chunkFieldLines(name, items, separator = '\n') {
    const fields = [];
    let current = '';
    for (const item of items) {
        if (current && current.length + separator.length + item.length > 1024) {
            fields.push(current);
            current = '';
        }
        current += (current ? separator : '') + item.slice(0, 1024);
    }
    if (current) fields.push(current);
    return fields.map((value, idx) => ({name: idx === 0 ? name : `${name} (${idx + 1})`.slice(0, 256), value}));
}

const ACTIVITY_LIST_BUDGET = 1700;

/**
 * Builds the mention list fields of the activity check results, capped so three lists fit in one embed
 * @param {string} name Field name
 * @param {{id: string}[]} members Members to list
 * @returns {{name: string, value: string}[]}
 */
function buildMentionFields(name, members) {
    if (!members.length) return [{name, value: localize('staff-management-system', 'info-none')}];
    const mentions = members.map(m => `<@${m.id}>`);
    let used = 0;
    let shown = 0;
    while (shown < mentions.length && used + mentions[shown].length + 2 <= ACTIVITY_LIST_BUDGET) {
        used += mentions[shown].length + 2;
        shown++;
    }
    const items = mentions.slice(0, shown);
    if (shown < mentions.length) items.push(localize('staff-management-system', 'ac-more', {count: mentions.length - shown}));
    return chunkFieldLines(name, items, ', ');
}

function parseStartDateInput(input, now = new Date()) {
    if (!input || !String(input).trim()) {
        return { startDate: new Date(now.getTime()), isFuture: false };
    }
    const match = String(input).trim().match(/^(\d{2})-(\d{2})-(\d{4})$/);
    if (!match) return { error: 'err-invalid-start-date' };

    const dd = parseInt(match[1], 10);
    const mm = parseInt(match[2], 10);
    const yyyy = parseInt(match[3], 10);
    const candidate = new Date(
        yyyy,
        mm - 1,
        dd,
        now.getHours(),
        now.getMinutes(),
        now.getSeconds(),
        now.getMilliseconds()
    );
    if (
        candidate.getFullYear() !== yyyy ||
        candidate.getMonth() !== mm - 1 ||
        candidate.getDate() !== dd
    ) {
        return { error: 'err-invalid-start-date' };
    }

    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const candStart = new Date(yyyy, mm - 1, dd).getTime();
    if (candStart < todayStart) return { error: 'err-past-start-date' };
    if (candStart === todayStart) return { startDate: new Date(now.getTime()), isFuture: false };
    return { startDate: candidate, isFuture: true };
}

function formatStatusLabel(status) {
    if (!status) return '';
    switch (status) {
        case 'PENDING': return localize('staff-management-system', 'status-label-pending');
        case 'SCHEDULED': return localize('staff-management-system', 'status-label-scheduled');
        case 'ACTIVE': return localize('staff-management-system', 'status-label-active');
        case 'APPROVED': return localize('staff-management-system', 'status-label-approved');
        case 'EXPIRED': return localize('staff-management-system', 'status-label-expired');
        case 'ENDED_EARLY': return localize('staff-management-system', 'status-label-ended-early');
        case 'ENDED': return localize('staff-management-system', 'status-label-ended');
        case 'CANCELLED': return localize('staff-management-system', 'status-label-cancelled');
        case 'DENIED': return localize('staff-management-system', 'status-label-denied');
        default:
            return String(status)
                .toLowerCase()
                .replace(/_/g, ' ')
                .replace(/\b\w/g, ch => ch.toUpperCase());
    }
}

module.exports = {
    getConfig,
    getSafeChannelId,
    parseDurationToDays,
    parseStartDateInput,
    formatStatusLabel,
    applyFooter,
    formatRoleMentions,
    checkStaffPermissions,
    canViewRecordsOf,
    buildPaginationRow,
    formatDuration,
    getIsoWeekNumber,
    chunkFieldLines,
    buildMentionFields
};
