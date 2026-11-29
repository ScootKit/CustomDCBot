const { MessageFlags } = require('discord.js');
const { localize } = require('../../../src/functions/localize');
const { getConfig } = require('../core/localHelpers');
const {
    handleCommonDutyCommand,
    buildActiveShiftsPayload,
    buildDutyAdminPayload,
    buttonHandlers,
    _test
} = require('../core/duty');

module.exports.autoComplete = {
    'manage': {
        'type': async function (interaction) {
            const config = getConfig(interaction.client, 'shifts');
            const dutyTypes = config.dutyTypes && config.dutyTypes.length > 0
                ? config.dutyTypes
                : ['Staff'];
            const focusedValue = interaction.value || '';

            const filtered = dutyTypes.filter(choice => choice.toLowerCase().startsWith(focusedValue.toLowerCase()));
            await interaction.respond(filtered.slice(0, 25).map(choice => ({
                name: choice,
                value: choice
            })));
        }
    },
    'leaderboard': {
        'type': async function (interaction) {
            const config = getConfig(interaction.client, 'shifts');
            const dutyTypes = config.dutyTypes && config.dutyTypes.length > 0
                ? config.dutyTypes
                : ['Staff'];
            const options = ['All', ...dutyTypes];
            const focusedValue = interaction.value || '';

            const filtered = options.filter(choice => choice.toLowerCase().startsWith(focusedValue.toLowerCase()));
            await interaction.respond(filtered.slice(0, 25).map(choice => ({
                name: choice,
                value: choice
            })));
        }
    },
    'time': {
        'type': async function (interaction) {
            const config = getConfig(interaction.client, 'shifts');
            const dutyTypes = config.dutyTypes && config.dutyTypes.length > 0
                ? config.dutyTypes
                : ['Staff'];
            const options = ['All', ...dutyTypes];
            const focusedValue = interaction.value || '';

            const filtered = options.filter(choice => choice.toLowerCase().startsWith(focusedValue.toLowerCase()));
            await interaction.respond(filtered.slice(0, 25).map(choice => ({
                name: choice,
                value: choice
            })));
        }
    }
};

module.exports.beforeSubcommand = async function (interaction) {
    await interaction.deferReply({
        flags: MessageFlags.Ephemeral
    });
};

module.exports.subcommands = {
    'manage': async function (i) {
        await handleCommonDutyCommand(i, 'manage');
    },
    'active': async function (i) {
        const payload = await buildActiveShiftsPayload(i.client);
        await i.editReply(payload);
    },
    'leaderboard': async function (i) {
        await handleCommonDutyCommand(i, 'leaderboard');
    },
    'time': async function (i) {
        await handleCommonDutyCommand(i, 'time');
    },
    'admin': async function (i) {
        const config = getConfig(i.client, 'shifts');
        if (!config || !config.enableShifts) return i.editReply({
            content: localize('staff-management-system', 'err-sh-dis')
        });

        const generalConfig = getConfig(i.client, 'configuration');
        const canManage = i.member.roles.cache.some(r => [...(generalConfig.supervisorRoles || []), ...(generalConfig.managementRoles || [])].includes(r.id)) || i.member.permissions.has('Administrator');
        if (!canManage) return i.editReply({
            content: localize('staff-management-system', 'err-no-perm')
        });

        const target = i.options.getMember('user');
        if (!target) return i.editReply({
            content: localize('staff-management-system', 'err-no-mem')
        });

        const payload = await buildDutyAdminPayload(i.client, target, i.member);
        await i.editReply(payload);
    }
};

module.exports.config = {
    name: 'duty',
    description: localize('staff-management-system', 'cmd-desc-duty'),
    usage: '/duty',
    type: 'slash',
    defaultPermission: false,
    disabled: function (client) {
        return !client.configurations['staff-management-system']['shifts']?.enableShifts;
    },
    options: [
        {
            type: 'SUB_COMMAND',
            name: 'manage',
            description: localize('staff-management-system', 'cmd-desc-duty-manage'),
            options: [
                {
                    type: 'STRING',
                    name: 'type',
                    description: localize('staff-management-system', 'cmd-desc-duty-manage-type'),
                    required: false,
                    autocomplete: true
                }
            ]
        },
        {
            type: 'SUB_COMMAND',
            name: 'active',
            description: localize('staff-management-system', 'cmd-desc-duty-active')
        },
        {
            type: 'SUB_COMMAND',
            name: 'leaderboard',
            description: localize('staff-management-system', 'cmd-desc-duty-lb'),
            options: [
                {
                    type: 'STRING',
                    name: 'type',
                    description: localize('staff-management-system', 'cmd-desc-duty-lb-type'),
                    required: false,
                    autocomplete: true
                }
            ]
        },
        {
            type: 'SUB_COMMAND',
            name: 'time',
            description: localize('staff-management-system', 'cmd-desc-duty-time'),
            options: [
                {
                    type: 'STRING',
                    name: 'type',
                    description: localize('staff-management-system', 'cmd-desc-duty-time-type'),
                    required: false,
                    autocomplete: true
                }
            ]
        },
        {
            type: 'SUB_COMMAND',
            name: 'admin',
            description: localize('staff-management-system', 'cmd-desc-duty-admin'),
            options: [
                {
                    type: 'USER',
                    name: 'user',
                    description: localize('staff-management-system', 'cmd-desc-duty-admin-user'),
                    required: true
                }
            ]
        }
    ]
};

// Re-export handlers & test helpers for compatibility
module.exports.buttonHandlers = buttonHandlers;
module.exports._test = _test;